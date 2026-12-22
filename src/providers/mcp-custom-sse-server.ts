import { CustomToolDefinition } from '../types/config';
import { CustomToolExecutor } from './custom-tool-executor';
import { logger } from '../logger';
import fs from 'fs';
import http from 'http';
import { EventEmitter } from 'events';
import {
  isWorkflowTool,
  executeWorkflowAsTool,
  createWorkflowToolDefinition,
  WorkflowToolDefinition,
  WorkflowToolContext,
  workflowInputsToJsonSchema,
} from './workflow-tool-executor';
import { isInlineWorkflowTool } from './custom-tool-executor';
import { WorkflowRegistry } from '../workflow-registry';
import {
  isScheduleTool,
  handleScheduleAction,
  buildScheduleToolContext,
  schedulePermissions,
  ScheduleToolArgs,
} from '../scheduler/schedule-tool';
import { isTaskProgressTool, handleTaskProgressAction } from '../agent-protocol/task-progress-tool';
// Legacy Slack-specific imports for backwards compatibility
import { extractSlackContext } from '../slack/schedule-tool-handler';
import { EnvironmentResolver } from '../utils/env-resolver';
import { rateLimitedFetch, type RateLimitConfig } from '../utils/rate-limiter';
import { createSecureSandbox, compileAndRun } from '../utils/sandbox';

/**
 * Check if a tool definition is an http_client tool
 */
function isHttpClientTool(tool: CustomToolDefinition | undefined): boolean {
  return Boolean(tool && tool.type === 'http_client' && (tool.base_url || (tool as any).url));
}

/**
 * Check if a tool definition is a UTCP tool
 */
function isUtcpTool(tool: CustomToolDefinition | undefined): boolean {
  return Boolean(tool && tool.type === 'utcp' && tool.__utcpManual);
}

/**
 * MCP Protocol message types
 */
interface MCPMessage {
  jsonrpc: '2.0';
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

/**
 * MCP Tools List Response
 */
interface MCPToolsListResponse {
  jsonrpc: '2.0';
  id: number | string;
  result: {
    tools: Array<{
      name: string;
      description?: string;
      inputSchema: {
        type: 'object';
        properties?: Record<string, unknown>;
        required?: string[];
        additionalProperties?: boolean;
      };
    }>;
  };
}

type MCPInputSchema = {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
};

/**
 * MCP Tool Call Request
 */
interface MCPToolCallRequest {
  jsonrpc: '2.0';
  id: number | string;
  method: 'tools/call';
  params: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

/**
 * MCP Tool Call Response
 */
interface MCPToolCallResponse {
  jsonrpc: '2.0';
  id: number | string;
  result?: {
    content: Array<
      | {
          type: 'text';
          text: string;
        }
      | {
          type: 'image';
          data: string;
          mimeType: string;
        }
    >;
  };
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

/**
 * SSE Client Connection
 */
interface SSEConnection {
  response: http.ServerResponse;
  id: string;
}

interface InFlightToolCall {
  toolName: string;
  startedAt: number;
  workspace?: {
    release(): void;
  };
  counted: boolean;
  released: boolean;
}

/**
 * Custom MCP Server interface
 */
export interface CustomMCPServer {
  start(): Promise<number>;
  stop(options?: { graceMs?: number; drainTimeoutMs?: number }): Promise<void>;
  getUrl(): string;
}

// Only these actions can produce a write receipt. Never echo a user-provided
// reminder, destination, tool argument, or raw provider error into a failure notice.
const scheduleWrites = new Map<string, string>([
  ['create', 'Created schedule'],
  ['update', 'Updated schedule'],
  ['cancel', 'Cancelled schedule'],
  ['pause', 'Paused schedule'],
  ['resume', 'Resumed schedule'],
  ['create_trigger', 'Created message trigger'],
  ['delete_trigger', 'Deleted message trigger'],
  ['update_trigger', 'Updated message trigger'],
]);

/**
 * SSE-based MCP server that exposes custom tools from YAML configuration
 * Implements the Model Context Protocol over Server-Sent Events
 */
export class CustomToolsSSEServer implements CustomMCPServer {
  private server: http.Server | null = null;
  private port: number = 0;
  private connections: Set<SSEConnection> = new Set();
  private toolExecutor: CustomToolExecutor;
  private sessionId: string;
  private debug: boolean;
  private eventBus: EventEmitter;
  private messageQueue: Map<string, MCPMessage[]> = new Map();
  private tools: Map<string, CustomToolDefinition>;
  private workflowContext?: WorkflowToolContext;
  private keepaliveInterval: NodeJS.Timeout | null = null;
  private activeToolCalls: number = 0;
  private inFlightToolCalls: Set<InFlightToolCall> = new Set();
  private lastActivityAt: number = Date.now();
  private gracefulStopRequested: boolean = false;
  // A server belongs to one AI check. Parallel checks may share the same session name.
  private readonly scheduleReceipts: Array<{ action: string; summary: string }> = [];
  private unconfirmedWrites = 0;

  get hasScheduleWrites(): boolean {
    return this.scheduleReceipts.length > 0 || this.unconfirmedWrites > 0;
  }

  get scheduleFailureMessage(): string | undefined {
    if (!this.hasScheduleWrites) return undefined;
    const receipts = this.scheduleReceipts;
    const parts = ['I could not finish the request.', ...receipts.slice(0, 6).map(r => r.summary)];
    if (receipts.length > 6) parts.push('Additional scheduler changes were confirmed.');
    if (this.unconfirmedWrites) {
      parts.push('Some scheduler changes could not be verified.');
    } else if (
      receipts.some(r => r.action === 'cancel') &&
      !receipts.some(r => r.action === 'create')
    ) {
      parts.push('No replacement schedule was confirmed.');
    }
    parts.push('Check your schedules before requesting further changes.');
    return parts.join(' ');
  }

  private static readonly KEEPALIVE_INTERVAL_MS = 30000; // 30 seconds

  constructor(
    tools: Map<string, CustomToolDefinition>,
    sessionId: string,
    debug: boolean = false,
    workflowContext?: WorkflowToolContext
  ) {
    this.sessionId = sessionId;
    this.debug = debug;
    this.eventBus = new EventEmitter();
    this.tools = tools;
    this.workflowContext = workflowContext;

    // Convert Map to Record for CustomToolExecutor (only for non-workflow tools)
    const toolsRecord: Record<string, CustomToolDefinition> = {};
    const workflowToolNames: string[] = [];

    // First pass: convert type: 'workflow' tools into WorkflowToolDefinition markers
    for (const [name, tool] of tools.entries()) {
      if (isInlineWorkflowTool(tool) && !isWorkflowTool(tool)) {
        // This is a type: 'workflow' tool from YAML config -- convert it
        const workflowToolDef = this.convertInlineWorkflowTool(name, tool);
        if (workflowToolDef) {
          this.tools.set(name, workflowToolDef);
        }
      }
    }

    // Second pass: separate workflow, http_client, and utcp tools from regular tools
    for (const [name, tool] of this.tools.entries()) {
      // Skip workflow, http_client, and utcp tools - they're handled separately
      if (isWorkflowTool(tool) || isHttpClientTool(tool) || isUtcpTool(tool)) {
        if (isWorkflowTool(tool)) {
          workflowToolNames.push(name);
        }
      } else {
        toolsRecord[name] = tool;
      }
    }

    // Warn if workflow tools are present but no context is provided
    if (workflowToolNames.length > 0 && !workflowContext) {
      logger.warn(
        `[CustomToolsSSEServer:${sessionId}] ${workflowToolNames.length} workflow tool(s) registered but no workflowContext provided. ` +
          `Tools [${workflowToolNames.join(', ')}] will fail at runtime. ` +
          `Pass workflowContext to enable workflow tool execution.`
      );
    }

    this.toolExecutor = new CustomToolExecutor(toolsRecord);

    if (this.debug) {
      const workflowToolCount = workflowToolNames.length;
      const regularToolCount = tools.size - workflowToolCount;
      logger.debug(
        `[CustomToolsSSEServer:${sessionId}] Initialized with ${regularToolCount} regular tools and ${workflowToolCount} workflow tools`
      );
    }
  }

  /**
   * Start the SSE server on an ephemeral port
   * Returns the actual bound port number
   */
  async start(): Promise<number> {
    return new Promise((resolve, reject) => {
      try {
        // Create HTTP server
        this.server = http.createServer((req, res) => {
          this.handleRequest(req, res).catch(error => {
            logger.error(
              `[CustomToolsSSEServer:${this.sessionId}] Request handler error: ${error}`
            );
          });
        });

        // Error handler
        this.server.on('error', (error: NodeJS.ErrnoException) => {
          if (error.code === 'EADDRINUSE') {
            // Port in use, let the OS pick another one
            if (this.debug) {
              logger.debug(
                `[CustomToolsSSEServer:${this.sessionId}] Port ${this.port} in use, retrying with new port`
              );
            }
            reject(new Error(`Port ${this.port} already in use`));
          } else {
            reject(error);
          }
        });

        // Listen on ephemeral port (0 = OS assigns)
        this.server.listen(0, 'localhost', () => {
          const address = this.server!.address();
          if (!address || typeof address === 'string') {
            reject(new Error('Failed to bind to port'));
            return;
          }

          this.port = address.port;
          if (this.debug) {
            logger.debug(
              `[CustomToolsSSEServer:${this.sessionId}] Started on http://localhost:${this.port}/sse`
            );
          }

          // Start keepalive to prevent connection timeouts during long AI thinking periods
          this.startKeepalive();

          resolve(this.port);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * Start sending periodic keepalive pings to all connections
   * This prevents the SSE connection from being closed during long idle periods
   */
  private startKeepalive(): void {
    if (this.keepaliveInterval) {
      return; // Already running
    }

    this.keepaliveInterval = setInterval(() => {
      if (this.connections.size === 0) {
        return;
      }

      for (const connection of this.connections) {
        try {
          // Send SSE comment as keepalive (: prefixed lines are comments in SSE)
          connection.response.write(`: keepalive ${Date.now()}\n\n`);
        } catch (error) {
          // Connection might be closed, will be cleaned up on next request
          if (this.debug) {
            logger.debug(
              `[CustomToolsSSEServer:${this.sessionId}] Keepalive failed for ${connection.id}: ${error}`
            );
          }
        }
      }

      if (this.debug) {
        logger.debug(
          `[CustomToolsSSEServer:${this.sessionId}] Sent keepalive to ${this.connections.size} connection(s)`
        );
      }
    }, CustomToolsSSEServer.KEEPALIVE_INTERVAL_MS);
  }

  /**
   * Stop the keepalive interval
   */
  private stopKeepalive(): void {
    if (this.keepaliveInterval) {
      clearInterval(this.keepaliveInterval);
      this.keepaliveInterval = null;
    }
  }

  private beginToolCall(
    toolName: string,
    workspace?: {
      acquire(): void;
      release(): void;
    }
  ): InFlightToolCall {
    if (workspace) {
      workspace.acquire();
    }

    const toolCall: InFlightToolCall = {
      toolName,
      startedAt: Date.now(),
      workspace,
      counted: true,
      released: false,
    };

    this.inFlightToolCalls.add(toolCall);
    this.activeToolCalls++;
    this.lastActivityAt = Date.now();

    return toolCall;
  }

  private finalizeToolCall(toolCall: InFlightToolCall, reason: 'completed' | 'forced-stop'): void {
    if (toolCall.counted) {
      this.activeToolCalls = Math.max(0, this.activeToolCalls - 1);
      toolCall.counted = false;
    }

    if (toolCall.workspace && !toolCall.released) {
      toolCall.workspace.release();
      toolCall.released = true;
    }

    this.inFlightToolCalls.delete(toolCall);
    this.lastActivityAt = Date.now();

    if (reason === 'forced-stop') {
      logger.warn(
        `[CustomToolsSSEServer:${this.sessionId}] Force-released stranded tool call '${toolCall.toolName}' after ${Date.now() - toolCall.startedAt}ms`
      );
    }
  }

  private forceDrainToolCalls(): void {
    if (this.inFlightToolCalls.size === 0) {
      if (this.activeToolCalls > 0) {
        logger.warn(
          `[CustomToolsSSEServer:${this.sessionId}] Resetting active tool counter with no in-flight records (${this.activeToolCalls})`
        );
        this.activeToolCalls = 0;
      }
      return;
    }

    for (const toolCall of Array.from(this.inFlightToolCalls)) {
      this.finalizeToolCall(toolCall, 'forced-stop');
    }
  }

  /**
   * Stop the server and cleanup resources
   */
  async stop(options?: { graceMs?: number; drainTimeoutMs?: number }): Promise<void> {
    const graceMs = this.getEnvNumber('VISOR_CUSTOM_TOOLS_GRACE_MS', 0);
    const drainTimeoutMs = this.getEnvNumber('VISOR_CUSTOM_TOOLS_DRAIN_TIMEOUT_MS', 60000);
    const effectiveGraceMs = options?.graceMs ?? graceMs;
    const effectiveDrainTimeoutMs = options?.drainTimeoutMs ?? drainTimeoutMs;

    if (effectiveGraceMs > 0) {
      const sinceLastActivity = Date.now() - this.lastActivityAt;
      const waitMs = Math.max(0, effectiveGraceMs - sinceLastActivity);
      if (waitMs > 0) {
        logger.debug(
          `[CustomToolsSSEServer:${this.sessionId}] Grace period before stop: ${waitMs}ms (activeToolCalls=${this.activeToolCalls})`
        );
        await new Promise(resolve => setTimeout(resolve, waitMs));
      }
    }

    if (this.activeToolCalls > 0) {
      const startedAt = Date.now();
      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] Waiting for ${this.activeToolCalls} active tool call(s) before stop`
      );
      while (this.activeToolCalls > 0 && Date.now() - startedAt < effectiveDrainTimeoutMs) {
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (this.activeToolCalls > 0) {
        logger.warn(
          `[CustomToolsSSEServer:${this.sessionId}] Drain timeout reached; stopping with ${this.activeToolCalls} active tool call(s)`
        );
        this.forceDrainToolCalls();
      }
    }

    if (this.debug) {
      logger.debug(`[CustomToolsSSEServer:${this.sessionId}] Stopping server...`);
    }

    // Stop keepalive first
    this.stopKeepalive();

    // Close all SSE connections
    for (const connection of this.connections) {
      try {
        connection.response.end();
      } catch (error) {
        if (this.debug) {
          logger.debug(
            `[CustomToolsSSEServer:${this.sessionId}] Error closing connection: ${error}`
          );
        }
      }
    }
    this.connections.clear();

    // Stop the HTTP server
    if (this.server) {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          // Force close after 5s
          if (this.debug) {
            logger.debug(
              `[CustomToolsSSEServer:${this.sessionId}] Force closing server after timeout`
            );
          }
          this.server?.close(() => resolve());
        }, 5000);

        this.server!.close(error => {
          clearTimeout(timeout);
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });

      this.server = null;
    }

    if (this.debug) {
      logger.debug(`[CustomToolsSSEServer:${this.sessionId}] Server stopped`);
    }
  }

  /**
   * Get the SSE endpoint URL
   */
  getUrl(): string {
    if (!this.port) {
      throw new Error('Server not started');
    }
    return `http://localhost:${this.port}/sse`;
  }

  /**
   * Handle incoming HTTP requests
   */
  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', `http://localhost:${this.port}`);
    if (this.debug) {
      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] HTTP ${req.method} ${url.pathname} (connections=${this.connections.size})`
      );
    }

    // Handle CORS preflight
    if (req.method === 'OPTIONS') {
      this.handleCORS(res);
      res.writeHead(204);
      res.end();
      return;
    }

    // GET /sse - Establish SSE connection (MCP standard pattern)
    if (req.method === 'GET' && url.pathname === '/sse') {
      this.handleSSEConnection(req, res);
      return;
    }

    // POST /sse - Combined SSE connection with initial message (legacy pattern for tests)
    if (req.method === 'POST' && url.pathname === '/sse') {
      await this.handleLegacySSEPost(req, res);
      return;
    }

    // POST /message - Handle MCP messages (MCP standard pattern)
    if (req.method === 'POST' && url.pathname === '/message') {
      await this.handleMessage(req, res);
      return;
    }

    // Not found
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  /**
   * Handle legacy POST /sse pattern (connection + message in one request)
   * This maintains backward compatibility with tests
   */
  private async handleLegacySSEPost(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    // Setup SSE headers
    this.handleCORS(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    // Create connection
    const connectionId = `conn-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
    const connection: SSEConnection = {
      response: res,
      id: connectionId,
    };
    this.connections.add(connection);

    if (this.debug) {
      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] Legacy SSE POST connection: ${connectionId} (connections=${this.connections.size})`
      );
    }

    // Parse request body and handle message
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
    });

    req.on('end', async () => {
      try {
        if (body.trim()) {
          const message = JSON.parse(body) as MCPMessage;
          await this.handleMCPMessage(connection, message);
        }
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'Unknown error';
        if (this.debug) {
          logger.error(
            `[CustomToolsSSEServer:${this.sessionId}] Error in legacy SSE POST: ${errorMsg}`
          );
        }
        this.sendErrorResponse(connection, null, -32700, 'Parse error', { error: errorMsg });
      }
    });

    // Handle disconnect
    req.on('close', () => {
      this.connections.delete(connection);
      if (this.debug) {
        logger.debug(
          `[CustomToolsSSEServer:${this.sessionId}] Legacy SSE POST connection closed: ${connectionId} (connections=${this.connections.size})`
        );
      }
    });
  }

  /**
   * Handle SSE connection establishment (GET /sse)
   */
  private handleSSEConnection(req: http.IncomingMessage, res: http.ServerResponse): void {
    // Setup SSE headers
    this.handleCORS(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    // Create connection ID
    const connectionId = `conn-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;

    // Register connection
    const connection: SSEConnection = {
      response: res,
      id: connectionId,
    };
    this.connections.add(connection);

    if (this.debug) {
      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] New SSE connection: ${connectionId} (connections=${this.connections.size})`
      );
    }

    // Send initial endpoint message with session ID for message routing
    this.sendSSE(
      connection,
      'endpoint',
      `http://localhost:${this.port}/message?sessionId=${connectionId}`
    );

    // Handle client disconnect
    req.on('close', () => {
      if (this.debug) {
        logger.debug(
          `[CustomToolsSSEServer:${this.sessionId}] Connection closed: ${connectionId} (connections=${this.connections.size})`
        );
      }
      this.connections.delete(connection);
    });
  }

  /**
   * Handle MCP message (POST /message)
   */
  private async handleMessage(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', `http://localhost:${this.port}`);
    const sessionId = url.searchParams.get('sessionId');

    // Find the connection for this session
    let connection: SSEConnection | undefined;
    for (const conn of this.connections) {
      if (conn.id === sessionId) {
        connection = conn;
        break;
      }
    }

    if (!connection) {
      // If no specific connection found, use the first available (for backwards compatibility)
      connection = this.connections.values().next().value;
    }

    if (!connection) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'No active SSE connection' }));
      if (this.debug) {
        logger.debug(
          `[CustomToolsSSEServer:${this.sessionId}] No active SSE connection for sessionId=${sessionId}`
        );
      }
      return;
    }

    // Parse request body
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
    });

    req.on('end', async () => {
      try {
        const message = JSON.parse(body) as MCPMessage;

        if (this.debug) {
          logger.debug(
            `[CustomToolsSSEServer:${this.sessionId}] Received message: ${JSON.stringify(message)}`
          );
        }

        // Send 202 response BEFORE handling the message. Tool execution
        // (e.g. engineer workflow running claude -p) can take many minutes.
        // If we await handleMCPMessage first, undici's headersTimeout (300s
        // default) kills the POST fetch on the client side with "fetch failed".
        this.handleCORS(res);
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'accepted' }));

        // Handle the MCP message asynchronously (tool results sent via SSE)
        await this.handleMCPMessage(connection!, message);
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'Unknown error';
        if (this.debug) {
          logger.error(
            `[CustomToolsSSEServer:${this.sessionId}] Error parsing message: ${errorMsg}`
          );
        }
        this.sendErrorResponse(connection!, null, -32700, 'Parse error', { error: errorMsg });

        // Only send error response if headers haven't been sent yet
        if (!res.headersSent) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Parse error', details: errorMsg }));
        }
      }
    });
  }

  /**
   * Handle CORS headers
   */
  private handleCORS(res: http.ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }

  /**
   * Send SSE message to client
   */
  private sendSSE(connection: SSEConnection, event: string, data: unknown): void {
    try {
      const dataStr = typeof data === 'string' ? data : JSON.stringify(data);

      // Log SSE message being sent (important for debugging MCP communication)
      const preview =
        dataStr.length > 300
          ? `${dataStr.substring(0, 150)}...${dataStr.substring(dataStr.length - 150)}`
          : dataStr;
      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] Sending SSE event='${event}' size=${dataStr.length} preview=${preview}`
      );

      connection.response.write(`event: ${event}\n`);
      connection.response.write(`data: ${dataStr}\n\n`);

      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] SSE message sent successfully, event='${event}'`
      );
    } catch (error) {
      logger.error(`[CustomToolsSSEServer:${this.sessionId}] Error sending SSE: ${error}`);
    }
  }

  /**
   * Handle MCP protocol messages
   */
  private async handleMCPMessage(connection: SSEConnection, message: MCPMessage): Promise<void> {
    if (this.debug) {
      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] Received MCP message: ${JSON.stringify(message)}`
      );
    }
    this.lastActivityAt = Date.now();

    // Handle tools/list request
    if (message.method === 'tools/list') {
      const response = await this.handleToolsList(message.id!);
      this.sendSSE(connection, 'message', response);
      return;
    }

    // Handle tools/call request
    if (message.method === 'tools/call') {
      const request = message as MCPToolCallRequest;
      const argsPreview = JSON.stringify(request.params.arguments).substring(0, 200);
      logger.info(
        `[CustomToolsSSEServer:${this.sessionId}] Received tools/call for '${request.params.name}' id=${request.id} args=${argsPreview}`
      );

      const response = await this.handleToolCall(
        request.id,
        request.params.name,
        request.params.arguments
      );

      logger.info(
        `[CustomToolsSSEServer:${this.sessionId}] Sending response for '${request.params.name}' id=${request.id} hasError=${!!response.error}`
      );
      this.sendSSE(connection, 'message', response);
      return;
    }

    // Handle initialize request
    if (message.method === 'initialize') {
      const response: MCPMessage = {
        jsonrpc: '2.0',
        id: message.id!,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: 'visor-custom-tools',
            version: '1.0.0',
          },
        },
      };
      this.sendSSE(connection, 'message', response);
      return;
    }

    // Handle notifications/initialized
    if (message.method === 'notifications/initialized') {
      // No response needed for notifications
      return;
    }

    // Unknown method
    this.sendErrorResponse(connection, message.id!, -32601, 'Method not found');
  }

  /**
   * Handle tools/list MCP request
   */
  private async handleToolsList(id: number | string): Promise<MCPToolsListResponse> {
    // Recursively ensure all array schemas have 'items' (Gemini rejects arrays without it)
    const fixArraySchemas = (obj: unknown): unknown => {
      if (!obj || typeof obj !== 'object') return obj;
      if (Array.isArray(obj)) return obj.map(fixArraySchemas);
      const record = obj as Record<string, unknown>;
      if (record.type === 'array' && !record.items) {
        record.items = { type: 'string' };
      }
      for (const key of Object.keys(record)) {
        if (typeof record[key] === 'object' && record[key] !== null) {
          fixArraySchemas(record[key]);
        }
      }
      return record;
    };

    // Gemini rejects schemas where `required` lists properties not in `properties`
    const fixRequiredFields = (obj: unknown): unknown => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
      const record = obj as Record<string, unknown>;
      if (
        Array.isArray(record.required) &&
        record.properties &&
        typeof record.properties === 'object'
      ) {
        const validProps = Object.keys(record.properties as Record<string, unknown>);
        record.required = (record.required as string[]).filter(r => validProps.includes(r));
      }
      for (const key of Object.keys(record)) {
        if (typeof record[key] === 'object' && record[key] !== null) {
          fixRequiredFields(record[key]);
        }
      }
      return record;
    };

    const normalizeInputSchema = (schema: Record<string, unknown> | undefined): MCPInputSchema => {
      if (schema && schema.type === 'object') {
        fixArraySchemas(schema);
        fixRequiredFields(schema);
        return schema as unknown as MCPInputSchema;
      }
      return {
        type: 'object',
        properties: {},
        required: [],
      };
    };

    const regularTools = (await this.toolExecutor.listMcpTools()).map(tool => ({
      ...tool,
      inputSchema: normalizeInputSchema(tool.inputSchema as Record<string, unknown> | undefined),
    }));
    const workflowTools = Array.from(this.tools.values())
      .filter(isWorkflowTool)
      .map(tool => ({
        name: tool.name,
        description: tool.description || `Execute ${tool.name}`,
        inputSchema: normalizeInputSchema(tool.inputSchema as Record<string, unknown> | undefined),
      }));
    const httpClientTools = Array.from(this.tools.values())
      .filter(isHttpClientTool)
      .map(tool => ({
        name: tool.name,
        description: tool.description || `Call ${tool.name} HTTP API`,
        inputSchema: normalizeInputSchema(tool.inputSchema as Record<string, unknown> | undefined),
      }));
    const utcpTools = Array.from(this.tools.values())
      .filter(isUtcpTool)
      .map(tool => ({
        name: tool.name,
        description: tool.description || `Call ${tool.name} via UTCP`,
        inputSchema: normalizeInputSchema(tool.inputSchema as Record<string, unknown> | undefined),
      }));
    const allTools = [...regularTools, ...workflowTools, ...httpClientTools, ...utcpTools];

    // Add graceful_stop tool for cooperative shutdown signaling
    allTools.push({
      name: 'graceful_stop',
      description: 'Signal this server to gracefully wind down all active tool executions.',
      inputSchema: { type: 'object', properties: {}, required: [] },
    });

    if (this.debug) {
      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] Listing ${allTools.length} tools: ${allTools.map(t => t.name).join(', ')}`
      );
    }

    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: allTools.map(tool => ({
          name: tool.name,
          description: tool.description || `Execute ${tool.name}`,
          inputSchema: normalizeInputSchema(tool.inputSchema),
        })),
      },
    };
  }

  /**
   * Handle tools/call MCP request
   */
  private async handleToolCall(
    id: number | string,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<MCPToolCallResponse> {
    const workspace = this.workflowContext?.workspace;
    const toolCall = this.beginToolCall(toolName, workspace);

    try {
      if (this.debug) {
        logger.debug(
          `[CustomToolsSSEServer:${this.sessionId}] Executing tool: ${toolName} with args: ${JSON.stringify(args)}`
        );
      }

      // Handle graceful_stop: shorten deadline so active workflows wind down,
      // then signal any running ProbeAgent sessions to initiate their own wind-down.
      if (toolName === 'graceful_stop') {
        this.gracefulStopRequested = true;

        // Emit telemetry event for the graceful_stop invocation
        try {
          const { addEvent } = require('../telemetry/trace-helpers');
          addEvent('graceful_stop.invoked', {
            'mcp.session_id': this.sessionId,
            'mcp.server': 'custom-tools-sse',
          });
        } catch {}

        if (this.workflowContext?.executionContext) {
          const newDeadline = Date.now() + 30000; // 30s wind-down window
          const current = this.workflowContext.executionContext.deadline;
          if (!current || newDeadline < current) {
            (this.workflowContext.executionContext as any).deadline = newDeadline;
          }
          // Emit telemetry for deadline change
          try {
            const { addEvent } = require('../telemetry/trace-helpers');
            addEvent('graceful_stop.deadline_shortened', {
              'mcp.session_id': this.sessionId,
              'graceful_stop.previous_deadline': current ?? 'none',
              'graceful_stop.new_deadline': newDeadline,
              'graceful_stop.remaining_ms': 30000,
            });
          } catch {}
        }
        // Signal all active ProbeAgent sessions to wind down gracefully.
        // This ensures currently-running AI steps (blocked on LLM calls) get
        // the wind-down message at their next step, rather than waiting for the
        // deadline to expire.
        let sessionCount = 0;
        try {
          const { SessionRegistry } = require('../session-registry');
          const registry = SessionRegistry.getInstance();
          const activeIds = registry.getActiveSessionIds();
          for (const sid of activeIds) {
            // Skip the parent/caller session — it must wait for child tool
            // responses before winding down, otherwise it has empty history
            // and produces a generic timeout message instead of summarizing
            // the actual work done by child workflows.
            if (sid === this.sessionId) {
              if (this.debug) {
                logger.debug(
                  `[CustomToolsSSEServer:${this.sessionId}] Skipping parent session ${sid} during graceful stop`
                );
              }
              continue;
            }
            const agent = registry.getSession(sid);
            if (agent && typeof (agent as any).triggerGracefulWindDown === 'function') {
              (agent as any).triggerGracefulWindDown();
              sessionCount++;
              logger.info(
                `[CustomToolsSSEServer:${this.sessionId}] Triggered graceful wind-down on ProbeAgent session ${sid}`
              );
              // Emit per-session telemetry
              try {
                const { addEvent } = require('../telemetry/trace-helpers');
                addEvent('graceful_stop.session_signaled', {
                  'mcp.session_id': this.sessionId,
                  'probe.session_id': sid,
                });
              } catch {}
            }
          }
        } catch (e) {
          // Best-effort: older Probe versions may not have triggerGracefulWindDown
          logger.debug(
            `[CustomToolsSSEServer:${this.sessionId}] Could not signal ProbeAgent sessions: ${e}`
          );
        }

        // Emit summary telemetry event
        try {
          const { addEvent } = require('../telemetry/trace-helpers');
          addEvent('graceful_stop.completed', {
            'mcp.session_id': this.sessionId,
            'graceful_stop.sessions_signaled': sessionCount,
          });
        } catch {}

        logger.info(`[CustomToolsSSEServer:${this.sessionId}] Graceful stop acknowledged`);
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: 'Stop acknowledged' }] },
        };
      }

      const write = isScheduleTool(toolName) ? scheduleWrites.get(String(args.action)) : undefined;
      // A thrown call may have committed before losing its response.
      const retryCount = write ? 0 : this.getEnvNumber('VISOR_CUSTOM_TOOLS_RETRY_COUNT', 0);
      const retryDelayMs = this.getEnvNumber('VISOR_CUSTOM_TOOLS_RETRY_DELAY_MS', 1000);
      let attempt = 0;
      let result: unknown;

      while (true) {
        try {
          // Check if this is the schedule tool
          if (isScheduleTool(toolName)) {
            // Extract context from various sources
            const webhookData = this.workflowContext?.executionContext?.webhookContext?.webhookData;
            const webhookEventType =
              this.workflowContext?.executionContext?.webhookContext?.eventType;
            const slackContext = webhookData
              ? extractSlackContext(webhookData as Map<string, unknown>)
              : null;

            // Get available workflows from visor config if available
            const visorCfg = (this.workflowContext as any)?.visorConfig;
            const availableWorkflows = visorCfg?.checks ? Object.keys(visorCfg.checks) : undefined;

            // Extract scheduler permissions from config
            const permissions = schedulePermissions(visorCfg?.scheduler?.permissions);

            // Build generic schedule tool context
            const scheduleContext = buildScheduleToolContext(
              {
                slackContext: slackContext
                  ? {
                      userId: slackContext.userId,
                      userName: slackContext.userName,
                      timezone: slackContext.timezone,
                      channelType: slackContext.channelType,
                      channelId: slackContext.channel,
                    }
                  : undefined,
                schedulerContext:
                  webhookEventType === 'schedule'
                    ? {
                        scheduleId: (this.workflowContext?.executionContext as any)?.inputs
                          ?.schedule?.id as string | undefined,
                      }
                    : undefined,
              },
              availableWorkflows,
              permissions,
              {
                outputType: args.output_type as 'slack' | 'github' | 'webhook' | 'none' | undefined,
                outputTarget: args.output_target as string | undefined,
              }
            );

            if (this.debug) {
              logger.debug(
                `[CustomToolsSSEServer:${this.sessionId}] Executing schedule tool for user ${scheduleContext.userId} (${scheduleContext.contextType})`
              );
            }

            // Execute generic schedule tool - AI provides structured data
            // Preserve all fields so update can reject unsupported edits instead of
            // silently dropping a requested change to timing or destination.
            const scheduleArgs = { ...args, action: args.action || 'list' } as ScheduleToolArgs;
            if (write) this.unconfirmedWrites++;
            const scheduleResult = await handleScheduleAction(scheduleArgs, scheduleContext);
            if (write) {
              this.unconfirmedWrites--;
              if (scheduleResult.success) {
                const id = scheduleResult.schedule?.id.slice(0, 8);
                const suffix = id && /^[a-f0-9]{8}$/i.test(id) ? ' ' + id : '';
                this.scheduleReceipts.push({
                  action: scheduleArgs.action,
                  summary: write + suffix + '.',
                });
              }
            }

            result = scheduleResult.success
              ? scheduleResult.message
              : `Error: ${scheduleResult.error}`;
            break;
          }

          // Check if this is the task_progress tool
          if (isTaskProgressTool(toolName)) {
            // Extract Slack context for filtering tasks to current thread
            const webhookData = this.workflowContext?.executionContext?.webhookContext?.webhookData;
            const slackCtx = webhookData
              ? extractSlackContext(webhookData as Map<string, unknown>)
              : null;

            // Get the task store from workflow context, execution context, or webhook data
            const taskStore =
              (this.workflowContext as any)?.taskStore ||
              (this.workflowContext?.executionContext as any)?.taskStore ||
              (this.workflowContext?.executionContext as any)?._parentContext?.taskStore ||
              (webhookData as Map<string, unknown>)?.get?.('__taskStore');

            if (!taskStore) {
              result = 'Error: Task store not available in this context';
              break;
            }

            const progressResult = await handleTaskProgressAction(
              {
                action: (args.action as 'list' | 'trace') || 'list',
                task_id: args.task_id as string | undefined,
              },
              {
                channelId: slackCtx?.channel || undefined,
                threadTs: slackCtx?.threadTs || undefined,
              },
              taskStore
            );

            result = progressResult.success
              ? progressResult.message
              : `Error: ${progressResult.error}`;
            break;
          }

          // Check if this is a workflow tool
          const tool = this.tools.get(toolName);
          if (tool && isWorkflowTool(tool)) {
            // After graceful_stop, reject new workflow invocations — they are
            // the long-running ones (engineer, code-explorer) that would restart
            // the cycle.  Short tools (slack-send-dm, etc.) are still allowed
            // so the agent can send a final message before stopping.
            if (this.gracefulStopRequested) {
              logger.warn(
                `[CustomToolsSSEServer:${this.sessionId}] Rejecting workflow tool '${toolName}' — graceful_stop already requested`
              );
              result =
                `[REJECTED] The server is shutting down (graceful_stop was called). ` +
                `Tool '${toolName}' cannot be started. Please produce your final answer now with the information you already have.`;
              break;
            }
            // Execute workflow tool
            if (!this.workflowContext) {
              throw new Error(
                `Workflow tool '${toolName}' requires workflow context but none was provided`
              );
            }

            if (this.debug) {
              logger.debug(
                `[CustomToolsSSEServer:${this.sessionId}] Executing workflow tool: ${toolName}`
              );
            }

            const workflowTool = tool as WorkflowToolDefinition;
            result = await executeWorkflowAsTool(
              workflowTool.__workflowId,
              args,
              this.workflowContext,
              workflowTool.__argsOverrides
            );
          } else if (tool && isHttpClientTool(tool)) {
            // Execute HTTP client tool — proxy REST API calls
            result = await this.executeHttpClientTool(tool, args);
          } else if (tool && isUtcpTool(tool)) {
            // Execute UTCP tool — call via UTCP SDK
            result = await this.executeUtcpTool(tool, toolName, args);
          } else {
            // Execute regular custom tool
            result = await this.toolExecutor.execute(toolName, args);
          }
          break;
        } catch (error) {
          const errorMsg = error instanceof Error ? error.message : 'Unknown error';
          if (attempt >= retryCount) {
            throw error;
          }
          const delay = Math.min(retryDelayMs * Math.pow(2, attempt), 30000);
          logger.warn(
            `[CustomToolsSSEServer:${this.sessionId}] Tool ${toolName} failed (attempt ${attempt + 1}/${retryCount + 1}): ${errorMsg}. Retrying in ${delay}ms`
          );
          await new Promise(resolve => setTimeout(resolve, delay));
          attempt++;
        }
      }

      // Format result as MCP response.
      // Avoid pretty-printing (null instead of 2) for large objects — JSON.stringify
      // with indentation on multi-MB objects blocks the event loop for seconds.
      let resultText: string;
      if (typeof result === 'string') {
        resultText = result;
      } else {
        // Use compact JSON to minimise CPU time and memory
        resultText = JSON.stringify(result);
      }

      // Cap result size to prevent event-loop stalls from multi-MB tool outputs.
      // 512 KB is generous for any AI to process; beyond that we truncate.
      const MAX_RESULT_BYTES = 512 * 1024;
      if (resultText.length > MAX_RESULT_BYTES) {
        const originalLen = resultText.length;
        const keepHead = Math.floor(MAX_RESULT_BYTES * 0.8);
        const keepTail = MAX_RESULT_BYTES - keepHead - 200; // room for truncation notice
        resultText =
          resultText.substring(0, keepHead) +
          `\n\n... [TRUNCATED: ${originalLen} chars total, showing first ${keepHead} and last ${keepTail} chars] ...\n\n` +
          resultText.substring(originalLen - keepTail);
        logger.warn(
          `[CustomToolsSSEServer:${this.sessionId}] Tool ${toolName} result truncated from ${originalLen} to ${resultText.length} chars`
        );
      }

      // Always log tool completion with result details (important for debugging MCP issues)
      const resultPreview =
        resultText.length > 500
          ? `${resultText.substring(0, 250)}...TRUNCATED(${resultText.length} chars)...${resultText.substring(resultText.length - 250)}`
          : resultText;
      logger.info(
        `[CustomToolsSSEServer:${this.sessionId}] Tool ${toolName} completed. Result size: ${resultText.length} chars`
      );
      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] Tool ${toolName} result preview: ${resultPreview}`
      );

      // Check if result contains an image file that should be included inline
      const contentBlocks: NonNullable<MCPToolCallResponse['result']>['content'] = [
        {
          type: 'text',
          text: resultText,
        },
      ];

      if (result && typeof result === 'object') {
        logger.info(
          `[CustomToolsSSEServer:${this.sessionId}] Image detection: keys=${Object.keys(result as any).join(',')}, type=${typeof result}`
        );
        // Search for file_path in common result structures:
        // Direct: { file_path, content_type }
        // Nested output: { output: { file_path, content_type } }
        // Workflow result wrapper: { result: { file_path, content_type } }
        const r = result as any;
        const filePath = r.file_path || r.output?.file_path || r.result?.file_path;
        const contentType =
          r.content_type || r.output?.content_type || r.result?.content_type || '';
        if (filePath && typeof filePath === 'string' && contentType.startsWith('image/')) {
          try {
            const imageBuffer = fs.readFileSync(filePath);
            contentBlocks.push({
              type: 'image',
              data: imageBuffer.toString('base64'),
              mimeType: contentType,
            });
            logger.info(
              `[CustomToolsSSEServer:${this.sessionId}] Included inline image from ${filePath} (${imageBuffer.length} bytes)`
            );
          } catch (imgErr) {
            logger.warn(
              `[CustomToolsSSEServer:${this.sessionId}] Failed to read image file ${filePath}: ${imgErr}`
            );
          }
        }
      }

      const response: MCPToolCallResponse = {
        jsonrpc: '2.0',
        id,
        result: {
          content: contentBlocks,
        },
      };

      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] Returning MCP response for ${toolName}, id=${id}, content_length=${resultText.length}`
      );

      return response;
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      logger.error(
        `[CustomToolsSSEServer:${this.sessionId}] Tool execution failed: ${toolName} - ${errorMsg}`
      );

      const isValidationError = errorMsg.startsWith('Invalid workflow inputs:');

      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: isValidationError ? -32602 : -32603,
          message: isValidationError
            ? `Invalid tool parameters: ${errorMsg}`
            : `Internal error during tool execution: ${errorMsg}`,
        },
      };
    } finally {
      this.finalizeToolCall(toolCall, 'completed');
    }
  }

  /**
   * Execute an http_client tool — proxy REST API calls through the configured base URL.
   */
  private async executeHttpClientTool(
    tool: CustomToolDefinition,
    args: Record<string, unknown>
  ): Promise<unknown> {
    const baseUrl = ((tool.base_url || (tool as any).url) as string).replace(/\/+$/, '');
    const apiPath = (args.path as string) || '';
    const method = ((args.method as string) || 'GET').toUpperCase();
    const queryParams = (args.query as Record<string, string>) || {};
    const body = args.body;
    const toolHeaders = tool.headers || {};
    const timeout = tool.timeout || 30000;

    // Build full URL
    let url = apiPath.startsWith('http') ? apiPath : `${baseUrl}/${apiPath.replace(/^\/+/, '')}`;

    // Append query parameters
    if (Object.keys(queryParams).length > 0) {
      const qs = new URLSearchParams(queryParams).toString();
      url += `${url.includes('?') ? '&' : '?'}${qs}`;
    }

    // Resolve environment variables in headers
    const resolvedHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(toolHeaders)) {
      resolvedHeaders[key] = String(EnvironmentResolver.resolveValue(value));
    }

    // Handle auth
    if (tool.auth) {
      const authType = tool.auth.type;
      if (authType === 'bearer' && tool.auth.token) {
        const token = String(EnvironmentResolver.resolveValue(tool.auth.token));
        resolvedHeaders['Authorization'] = `Bearer ${token}`;
      } else if (authType === 'oauth2_client_credentials' && tool.auth.token_url) {
        const { OAuth2TokenCache } = await import('../utils/oauth2-token-cache');
        const tokenCache = OAuth2TokenCache.getInstance();
        const token = await tokenCache.getToken(tool.auth as any);
        resolvedHeaders['Authorization'] = `Bearer ${token}`;
      }
    }

    if (this.debug) {
      logger.debug(`[CustomToolsSSEServer:${this.sessionId}] HTTP client: ${method} ${url}`);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
      const requestOptions: RequestInit = {
        method,
        headers: resolvedHeaders,
        signal: controller.signal,
      };

      if (method !== 'GET' && body) {
        requestOptions.body = typeof body === 'string' ? body : JSON.stringify(body);
        if (!resolvedHeaders['Content-Type'] && !resolvedHeaders['content-type']) {
          resolvedHeaders['Content-Type'] = 'application/json';
        }
      }

      const rateLimitConfig = tool.rate_limit as RateLimitConfig | undefined;
      const response = await rateLimitedFetch(url, requestOptions, rateLimitConfig);
      clearTimeout(timeoutId);

      if (!response.ok) {
        let errorBody = '';
        try {
          errorBody = await response.text();
        } catch {}
        throw new Error(
          `HTTP ${response.status}: ${response.statusText}${errorBody ? ` - ${errorBody.substring(0, 500)}` : ''}`
        );
      }

      // Parse response
      const contentType = response.headers.get('content-type');
      let data: unknown;
      if (contentType && contentType.includes('application/json')) {
        data = await response.json();
      } else {
        const text = await response.text();
        if (text.trim().startsWith('{') || text.trim().startsWith('[')) {
          try {
            data = JSON.parse(text);
          } catch {
            data = text;
          }
        } else {
          data = text;
        }
      }

      // Apply transform_js if configured on the tool definition
      const transformJs = tool.transform_js as string | undefined;
      if (transformJs && data !== undefined) {
        try {
          const sandbox = createSecureSandbox();
          const jsScope: Record<string, unknown> = {
            output: data,
            path: apiPath,
            method,
            query: queryParams,
            args,
          };
          data = compileAndRun(sandbox, transformJs, jsScope, {
            injectLog: true,
            logPrefix: `🔍 [${tool.type}:transform_js]`,
            wrapFunction: true,
          });
          if (this.debug) {
            logger.debug(
              `[CustomToolsSSEServer:${this.sessionId}] Applied transform_js for http_client tool`
            );
          }
        } catch (error) {
          logger.error(
            `[CustomToolsSSEServer:${this.sessionId}] transform_js failed: ${error instanceof Error ? error.message : 'Unknown error'}`
          );
        }
      }

      return data;
    } catch (error: unknown) {
      clearTimeout(timeoutId);
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`HTTP client request timed out after ${timeout}ms`);
      }
      throw error;
    }
  }

  /**
   * Execute a UTCP tool — delegates to UtcpCheckProvider.callTool() for shared lifecycle.
   */
  private async executeUtcpTool(
    tool: CustomToolDefinition,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<unknown> {
    const manual = tool.__utcpManual;
    const utcpToolName = tool.__utcpToolName || toolName;

    if (!manual) {
      throw new Error(`UTCP tool '${toolName}' missing manual configuration`);
    }

    if (this.debug) {
      logger.debug(
        `[CustomToolsSSEServer:${this.sessionId}] Executing UTCP tool '${utcpToolName}' with args: ${JSON.stringify(args)}`
      );
    }

    const { UtcpCheckProvider } = await import('./utcp-check-provider');
    return UtcpCheckProvider.callTool(manual, utcpToolName, args, {
      variables: tool.__utcpVariables || {},
      plugins: tool.__utcpPlugins || ['http'],
      timeoutMs: tool.timeout || 60000,
    });
  }

  /**
   * Convert a type: 'workflow' tool definition into a WorkflowToolDefinition marker.
   *
   * For inline workflow tools (with `steps`), registers a synthetic workflow in
   * WorkflowRegistry so it can be executed via WorkflowCheckProvider.
   *
   * For file-referenced workflow tools (with `workflow` field), resolves from
   * WorkflowRegistry by ID.
   */
  private convertInlineWorkflowTool(
    name: string,
    tool: CustomToolDefinition
  ): WorkflowToolDefinition | null {
    const registry = WorkflowRegistry.getInstance();

    if (tool.steps) {
      // Inline workflow: register a synthetic workflow in the registry
      const workflowId = tool.workflow || `inline-tool-${name}`;
      const syntheticWorkflow = {
        id: workflowId,
        name: tool.name || name,
        description: tool.description,
        inputs: tool.inputs?.map(inp => ({
          name: inp.name,
          schema: {
            type: 'string' as const,
            ...inp.schema,
          } as import('../types/workflow').JsonSchema,
          required: inp.required,
          default: inp.default,
          description: inp.description,
        })),
        outputs: tool.outputs?.map(out => ({
          name: out.name,
          description: out.description,
          value: out.value,
          value_js: out.value_js,
        })),
        steps: tool.steps,
        checks: tool.steps,
      };

      if (!registry.has(workflowId)) {
        registry.register(syntheticWorkflow as any);
        if (this.debug) {
          logger.debug(
            `[CustomToolsSSEServer:${this.sessionId}] Registered inline workflow '${workflowId}' from tool '${name}'`
          );
        }
      }

      const inputSchema = workflowInputsToJsonSchema(tool.inputs as any);
      return {
        name: tool.name || name,
        description: tool.description || `Execute ${name} workflow`,
        inputSchema,
        exec: '',
        __isWorkflowTool: true,
        __workflowId: workflowId,
      };
    } else if (tool.workflow) {
      // File-referenced or registry-referenced workflow
      const workflowId = tool.workflow;
      const workflow = registry.get(workflowId);

      // Skill-level inputs (object, not array) serve as pre-filled overrides for the workflow.
      // Array inputs are inline workflow input definitions (handled in the branch above).
      const skillInputOverrides =
        tool.inputs && !Array.isArray(tool.inputs)
          ? (tool.inputs as Record<string, unknown>)
          : undefined;

      if (workflow) {
        // Build inputSchema from the registered workflow's inputs
        // Pass skill-level inputs as argsOverrides so they're pre-filled and hidden from the AI schema
        return createWorkflowToolDefinition(workflow, skillInputOverrides, tool.name || name);
      }

      // Workflow not yet in registry -- create a placeholder that will resolve at call time
      const inputSchema = tool.inputs
        ? workflowInputsToJsonSchema(tool.inputs as any)
        : { type: 'object' as const, properties: {}, required: [] as string[] };

      if (this.debug) {
        logger.debug(
          `[CustomToolsSSEServer:${this.sessionId}] Workflow '${workflowId}' not in registry yet; creating deferred tool '${name}'`
        );
      }

      return {
        name: tool.name || name,
        description: tool.description || `Execute ${workflowId} workflow`,
        inputSchema,
        exec: '',
        __isWorkflowTool: true,
        __workflowId: workflowId,
        __argsOverrides: skillInputOverrides,
      };
    }

    logger.warn(
      `[CustomToolsSSEServer:${this.sessionId}] Workflow tool '${name}' has neither 'steps' nor 'workflow' field`
    );
    return null;
  }

  private getEnvNumber(name: string, fallback: number): number {
    const raw = process.env[name];
    if (!raw) return fallback;
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  /**
   * Send error response via SSE
   */
  private sendErrorResponse(
    connection: SSEConnection,
    id: number | string | null,
    code: number,
    message: string,
    data?: unknown
  ): void {
    const errorResponse: MCPMessage = {
      jsonrpc: '2.0',
      id: id ?? 'error',
      error: {
        code,
        message,
        data,
      },
    };

    this.sendSSE(connection, 'message', errorResponse);
  }
}
