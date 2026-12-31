/**
 * Workflow Tool Executor - enables workflows to be used as AI custom tools
 *
 * This module provides functions to:
 * 1. Convert workflow inputs to JSON Schema for tool definitions
 * 2. Create synthetic tool definitions from workflows
 * 3. Check if a tool is a workflow wrapper
 * 4. Execute workflows as tools
 */

import { CustomToolDefinition } from '../types/config';
import type { WorkflowDefinition, WorkflowInputParam } from '../types/workflow';
import { WorkflowRegistry } from '../workflow-registry';
import { PRInfo } from '../pr-analyzer';
import { ReviewSummary } from '../reviewer';
import { ExecutionContext } from './check-provider.interface';
import { logger } from '../logger';

/**
 * Marker interface for workflow-based tools
 */
export interface WorkflowToolDefinition extends CustomToolDefinition {
  /** Indicates this is a workflow tool */
  __isWorkflowTool: true;
  /** The workflow ID */
  __workflowId: string;
  /** Pre-filled args to merge with tool call args */
  __argsOverrides?: Record<string, unknown>;
}

/**
 * Context for workflow tool execution
 */
export interface WorkflowToolContext {
  prInfo: PRInfo;
  outputs?: Map<string, ReviewSummary>;
  executionContext?: ExecutionContext;
  /** Workspace manager for reference counting during async operations */
  workspace?: import('../utils/workspace-manager').WorkspaceManager;
}

/**
 * Workflow tool reference in ai_custom_tools config
 */
export interface WorkflowToolReference {
  workflow: string;
  args?: Record<string, unknown>;
  /** Optional name override. When set, the tool is registered under this name
   *  instead of workflow.id. Used when ai_mcp_servers_js maps a server entry
   *  name (e.g. "code-explorer") to a workflow with a different id. */
  name?: string;
}

/**
 * Convert workflow input parameters to JSON Schema for tool definition
 */
export function workflowInputsToJsonSchema(
  inputs?: WorkflowInputParam[]
): CustomToolDefinition['inputSchema'] {
  if (!inputs || inputs.length === 0) {
    return {
      type: 'object',
      properties: {},
      required: [],
    };
  }

  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const input of inputs) {
    // Convert workflow JsonSchema to tool inputSchema property
    const propSchema: Record<string, unknown> = {};

    if (input.schema) {
      // Copy schema properties
      propSchema.type = input.schema.type || 'string';
      if (input.schema.description) propSchema.description = input.schema.description;
      if (input.schema.enum) propSchema.enum = input.schema.enum;
      if (input.schema.default !== undefined) propSchema.default = input.schema.default;
      if (input.schema.minimum !== undefined) propSchema.minimum = input.schema.minimum;
      if (input.schema.maximum !== undefined) propSchema.maximum = input.schema.maximum;
      if (input.schema.minLength !== undefined) propSchema.minLength = input.schema.minLength;
      if (input.schema.maxLength !== undefined) propSchema.maxLength = input.schema.maxLength;
      if (input.schema.pattern) propSchema.pattern = input.schema.pattern;
      if (input.schema.format) propSchema.format = input.schema.format;
      if (input.schema.properties) propSchema.properties = input.schema.properties;
      if (input.schema.items) propSchema.items = input.schema.items;
      // Gemini rejects array schemas without items — add default if missing
      if (propSchema.type === 'array' && !propSchema.items) {
        propSchema.items = { type: 'string' };
      }
      if (input.schema.additionalProperties !== undefined) {
        propSchema.additionalProperties = input.schema.additionalProperties;
      }
    } else {
      // Default to string type
      propSchema.type = 'string';
    }

    // Use input-level description if schema doesn't have one
    if (!propSchema.description && input.description) {
      propSchema.description = input.description;
    }

    // Use input-level default if schema doesn't have one
    if (propSchema.default === undefined && input.default !== undefined) {
      propSchema.default = input.default;
    }

    properties[input.name] = propSchema;

    // Check if required (default is true if not specified)
    if (input.required !== false && input.default === undefined) {
      required.push(input.name);
    }
  }

  return {
    type: 'object',
    properties,
    required: required.length > 0 ? required : undefined,
  };
}

// These built-ins accept decision credentials and endpoint environment variable
// names. Only the workflow author may configure these inputs.
function trustedDecisionInputs(workflowId: string, overrides?: Record<string, unknown>): string[] {
  if (workflowId === 'intent-router') return ['router'];
  if (workflowId !== 'assistant') return [];
  // When a caller opts into completion checks, the model must not be able
  // to add its own criteria, supply new intent IDs, or bypass an allowlist.
  return overrides?.completion_check
    ? ['router', 'completion_check', 'intents', 'skills']
    : ['router', 'completion_check'];
}

/**
 * Create a synthetic tool definition from a workflow
 *
 * Note: This function creates a new schema object and does not mutate the input.
 */
export function createWorkflowToolDefinition(
  workflow: WorkflowDefinition,
  argsOverrides?: Record<string, unknown>,
  nameOverride?: string
): WorkflowToolDefinition {
  const trusted = trustedDecisionInputs(workflow.id, argsOverrides);
  const baseSchema = workflowInputsToJsonSchema(
    workflow.inputs?.filter(input => !trusted.includes(input.name))
  );

  // Create a copy of the schema to avoid mutating the original
  // This ensures the same workflow can be used to create multiple tool definitions
  let inputSchema = baseSchema;

  // Remove properties that are pre-filled via argsOverrides
  if (argsOverrides && baseSchema && typeof baseSchema === 'object') {
    const baseProperties = baseSchema.properties as Record<string, unknown> | undefined;
    const baseRequired = baseSchema.required as string[] | undefined;

    // Create shallow copies to avoid mutation
    const filteredProperties = baseProperties ? { ...baseProperties } : {};
    for (const key of Object.keys(argsOverrides)) {
      delete filteredProperties[key];
    }

    const filteredRequired = baseRequired
      ? baseRequired.filter((r: string) => !(r in argsOverrides))
      : undefined;

    inputSchema = {
      ...baseSchema,
      properties: filteredProperties,
      required: filteredRequired && filteredRequired.length > 0 ? filteredRequired : undefined,
    };
  }

  return {
    name: nameOverride || workflow.id,
    description: workflow.description || `Execute the ${workflow.name} workflow`,
    inputSchema,
    // Workflow tools don't have an exec command - they're executed specially
    exec: '',
    // Marker properties
    __isWorkflowTool: true,
    __workflowId: workflow.id,
    __argsOverrides: argsOverrides,
  };
}

/**
 * Check if a tool definition is a workflow tool wrapper
 */
export function isWorkflowTool(tool: CustomToolDefinition): tool is WorkflowToolDefinition {
  return (tool as WorkflowToolDefinition).__isWorkflowTool === true;
}

/**
 * Check if a custom tool reference is a workflow reference
 */
export function isWorkflowToolReference(
  item: string | WorkflowToolReference
): item is WorkflowToolReference {
  return typeof item === 'object' && item !== null && 'workflow' in item;
}

/**
 * Execute a workflow as a tool
 */
export async function executeWorkflowAsTool(
  workflowId: string,
  args: Record<string, unknown>,
  context: WorkflowToolContext,
  argsOverrides?: Record<string, unknown>
): Promise<unknown> {
  const registry = WorkflowRegistry.getInstance();
  const workflow = registry.get(workflowId);

  if (!workflow) {
    throw new Error(`Workflow '${workflowId}' not found in registry`);
  }

  logger.debug(`[WorkflowToolExecutor] Executing workflow '${workflowId}' as tool`);

  // The model can submit fields absent from its schema. Filter before applying
  // trusted overrides, including inherited routing through a prototype setter.
  const toolArgs = { ...args };
  const trusted = trustedDecisionInputs(workflow.id, argsOverrides);
  if (trusted.length) {
    for (const key of trusted) delete toolArgs[key];
    delete toolArgs.__proto__;
  }
  const mergedArgs = { ...toolArgs, ...argsOverrides };

  // Dynamically import WorkflowCheckProvider to avoid circular dependencies
  const { WorkflowCheckProvider } = await import('./workflow-check-provider');
  const provider = new WorkflowCheckProvider();

  // Build the check config for the workflow provider
  const checkConfig = {
    type: 'workflow',
    workflow: workflowId,
    args: mergedArgs,
    checkName: `workflow-tool-${workflowId}`,
  };

  // Execute the workflow
  const result = await provider.execute(
    context.prInfo,
    checkConfig,
    context.outputs,
    context.executionContext
  );

  // Return the output from the workflow execution
  // The workflow output is the most useful part for AI tools
  const output = (result as any).output;

  // Log what we're returning (important for debugging MCP tool results)
  const outputKeys = output ? Object.keys(output) : [];
  const outputPreview = output ? JSON.stringify(output).substring(0, 500) : 'undefined';
  logger.info(
    `[WorkflowToolExecutor] Workflow '${workflowId}' completed. Output keys: [${outputKeys.join(', ')}]`
  );
  logger.debug(`[WorkflowToolExecutor] Workflow '${workflowId}' output preview: ${outputPreview}`);

  if (output !== undefined) {
    // If the workflow output carries _rawOutput (from DSL execute_plan output()),
    // extract it and wrap in <<<RAW_OUTPUT>>> delimiters so the calling ProbeAgent
    // can extract it via extractRawOutputBlocks before the LLM sees the tool result.
    // This ensures raw data passes through the full chain without any LLM touching it.
    if (output && typeof output === 'object' && typeof (output as any)._rawOutput === 'string') {
      const rawOutput = (output as any)._rawOutput;
      const cleanOutput = { ...output };
      delete (cleanOutput as any)._rawOutput;
      const jsonStr = JSON.stringify(cleanOutput, null, 2);
      logger.debug(
        `[WorkflowToolExecutor] Wrapping _rawOutput (${rawOutput.length} chars) in RAW_OUTPUT delimiters for '${workflowId}'`
      );
      return jsonStr + '\n<<<RAW_OUTPUT>>>\n' + rawOutput + '\n<<<END_RAW_OUTPUT>>>';
    }
    return output;
  }

  // Fall back to content if no structured output
  if ((result as any).content) {
    logger.debug(`[WorkflowToolExecutor] Using content fallback for '${workflowId}'`);
    return (result as any).content;
  }

  // Fall back to the full result
  logger.debug(`[WorkflowToolExecutor] Using full result fallback for '${workflowId}'`);
  return result;
}

/**
 * Resolve an ai_custom_tools item to a tool definition
 * Returns undefined if the item is not a workflow reference
 */
export function resolveWorkflowToolFromItem(
  item: string | WorkflowToolReference
): WorkflowToolDefinition | undefined {
  const registry = WorkflowRegistry.getInstance();

  if (typeof item === 'string') {
    // Check if string matches a registered workflow
    if (registry.has(item)) {
      const workflow = registry.get(item)!;
      return createWorkflowToolDefinition(workflow);
    }
    return undefined;
  }

  if (isWorkflowToolReference(item)) {
    const workflow = registry.get(item.workflow);
    if (!workflow) {
      logger.warn(`[WorkflowToolExecutor] Workflow '${item.workflow}' not found in registry`);
      return undefined;
    }
    return createWorkflowToolDefinition(workflow, item.args, item.name);
  }

  return undefined;
}
