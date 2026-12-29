import {
  __esm
} from "./chunk-J7LXIPZS.mjs";

// src/interactions/questions.ts
import Ajv from "ajv";
var questionSchema, valid;
var init_questions = __esm({
  "src/interactions/questions.ts"() {
    "use strict";
    questionSchema = {
      type: "object",
      additionalProperties: false,
      required: ["title", "questions"],
      properties: {
        title: { type: "string", minLength: 1, maxLength: 150 },
        evidence: { type: "string", maxLength: 2400 },
        questions: {
          type: "array",
          minItems: 1,
          maxItems: 8,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "label", "type"],
            properties: {
              id: { type: "string", pattern: "^[a-z][a-z0-9_]{0,31}$" },
              label: { type: "string", minLength: 1, maxLength: 150 },
              type: {
                type: "string",
                enum: ["text", "single_choice", "multiple_choice", "confirmation"]
              },
              required: { type: "boolean" },
              allow_custom: { type: "boolean" },
              options: {
                type: "array",
                minItems: 1,
                maxItems: 10,
                uniqueItems: true,
                items: { type: "string", minLength: 1, maxLength: 64 }
              }
            }
          }
        }
      }
    };
    valid = new Ajv().compile(questionSchema);
  }
});

// src/interactions/run.ts
import { AsyncLocalStorage } from "async_hooks";
var active, currentInteraction, assistant;
var init_run = __esm({
  "src/interactions/run.ts"() {
    "use strict";
    init_questions();
    active = new AsyncLocalStorage();
    currentInteraction = () => active.getStore();
    assistant = new AsyncLocalStorage();
  }
});

// src/slack/markdown.ts
import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
async function renderMermaidToPng(mermaidCode) {
  const tmpDir = os.tmpdir();
  const inputFile = path.join(
    tmpDir,
    `mermaid-${Date.now()}-${Math.random().toString(36).slice(2)}.mmd`
  );
  const outputFile = path.join(
    tmpDir,
    `mermaid-${Date.now()}-${Math.random().toString(36).slice(2)}.png`
  );
  try {
    fs.writeFileSync(inputFile, mermaidCode, "utf-8");
    const chromiumPaths = [
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/google-chrome",
      "/usr/bin/chrome"
    ];
    let chromiumPath;
    for (const p of chromiumPaths) {
      if (fs.existsSync(p)) {
        chromiumPath = p;
        break;
      }
    }
    const env = { ...process.env };
    if (chromiumPath) {
      env.PUPPETEER_EXECUTABLE_PATH = chromiumPath;
    }
    const result = await new Promise((resolve) => {
      const proc = spawn(
        "npx",
        [
          "--yes",
          "@mermaid-js/mermaid-cli",
          "-i",
          inputFile,
          "-o",
          outputFile,
          "-e",
          "png",
          "-b",
          "white",
          "-w",
          "1200"
        ],
        {
          timeout: 6e4,
          // 60 second timeout (first run may download packages)
          stdio: ["pipe", "pipe", "pipe"],
          env
        }
      );
      let stderr = "";
      proc.stderr?.on("data", (data) => {
        stderr += data.toString();
      });
      proc.stderr?.on("error", () => {
      });
      proc.stdout?.on("error", () => {
      });
      proc.on("close", (code) => {
        if (code === 0) {
          resolve({ success: true });
        } else {
          resolve({ success: false, error: stderr || `Exit code ${code}` });
        }
      });
      proc.on("error", (err) => {
        resolve({ success: false, error: err.message });
      });
    });
    if (!result.success) {
      console.warn(`Mermaid rendering failed: ${result.error}`);
      return null;
    }
    if (!fs.existsSync(outputFile)) {
      console.warn("Mermaid output file not created");
      return null;
    }
    const pngBuffer = fs.readFileSync(outputFile);
    return pngBuffer;
  } catch (e) {
    console.warn(`Mermaid rendering error: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  } finally {
    try {
      if (fs.existsSync(inputFile)) fs.unlinkSync(inputFile);
      if (fs.existsSync(outputFile)) fs.unlinkSync(outputFile);
    } catch {
    }
  }
}
function replaceMermaidBlocks(text, diagrams, replacement = "_(See diagram above)_") {
  if (diagrams.length === 0) return text;
  const sorted = [...diagrams].sort((a, b) => b.startIndex - a.startIndex);
  let result = text;
  sorted.forEach((diagram, sortedIndex) => {
    const originalIndex = diagrams.length - 1 - sortedIndex;
    const rep = typeof replacement === "function" ? replacement(originalIndex) : replacement;
    result = result.slice(0, diagram.startIndex) + rep + result.slice(diagram.endIndex);
  });
  return result;
}
function markdownToSlack(text) {
  if (!text || typeof text !== "string") return "";
  const lines = text.split(/\r?\n/);
  let inCodeBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trimStart();
    if (/^```/.test(trimmed)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;
    let line = lines[i];
    line = line.replace(
      /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
      (_m, alt, url) => `<${url}|${alt || "image"}>`
    );
    line = line.replace(
      /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
      (_m, label, url) => `<${url}|${label}>`
    );
    line = line.replace(/\*\*([^*]+)\*\*/g, (_m, inner) => `*${inner}*`);
    line = line.replace(/__([^_]+)__/g, (_m, inner) => `*${inner}*`);
    const headerMatch = /^(#{1,6})\s+(.+)$/.exec(line.trimStart());
    if (headerMatch) {
      const [, hashes, headerText] = headerMatch;
      const prevLine = i > 0 ? lines[i - 1].trim() : "";
      const prevIsHeaderOrFence = /^#{1,6}\s+/.test(prevLine) || /^\*[^*]+\*$/.test(prevLine) || /^```/.test(prevLine);
      if (hashes.length <= 2 && i > 0 && prevLine !== "" && !prevIsHeaderOrFence) {
        lines[i] = `
*${headerText.trim()}*`;
      } else {
        lines[i] = `*${headerText.trim()}*`;
      }
      continue;
    }
    const bulletMatch = /^(\s*)([-*])\s+(.+)$/.exec(line);
    if (bulletMatch) {
      const [, indent, , rest] = bulletMatch;
      lines[i] = `${indent}\u2022 ${rest}`;
      continue;
    }
    lines[i] = line;
  }
  return lines.join("\n");
}
function extractFileSections(text) {
  const sections = [];
  const delimRegex = /^--- ([\w][\w.\-]*\.\w+) ---$/gm;
  const delimiters = [];
  let m;
  while ((m = delimRegex.exec(text)) !== null) {
    delimiters.push({
      filename: m[1],
      start: m.index,
      end: m.index + m[0].length
    });
  }
  if (delimiters.length === 0) return sections;
  for (let i = 0; i < delimiters.length; i++) {
    const open = delimiters[i];
    const contentStart = open.end < text.length && text[open.end] === "\n" ? open.end + 1 : open.end;
    const sectionEnd = i + 1 < delimiters.length ? delimiters[i + 1].start : text.length;
    const content = text.substring(contentStart, sectionEnd).trim();
    if (content.length > 0) {
      sections.push({
        fullMatch: text.substring(open.start, sectionEnd),
        filename: open.filename,
        content,
        startIndex: open.start,
        endIndex: sectionEnd
      });
    }
  }
  return sections;
}
function replaceFileSections(text, sections, replacement = (idx) => `_(See file: ${sections[idx].filename} above)_`) {
  if (sections.length === 0) return text;
  const sorted = [...sections].sort((a, b) => b.startIndex - a.startIndex);
  let result = text;
  sorted.forEach((section, sortedIndex) => {
    const originalIndex = sections.length - 1 - sortedIndex;
    const rep = typeof replacement === "function" ? replacement(originalIndex) : replacement;
    result = result.slice(0, section.startIndex) + rep + result.slice(section.endIndex);
  });
  return result;
}
function formatSlackText(text) {
  return markdownToSlack(text);
}
function chunkText(text, limit = 4e3) {
  if (!text || typeof text !== "string" || text.length <= limit) {
    return [text || ""];
  }
  const effectiveLimit = limit > 0 ? limit : 4e3;
  const chunks = [];
  const lines = text.split(/\r?\n/);
  let current = "";
  let inCodeBlock = false;
  let codeBlockLang = "";
  const closeBlock = (c) => c.endsWith("\n") ? c + "```" : c + "\n```";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();
    const isFence = /^```/.test(trimmed);
    if (!inCodeBlock) {
      if (isFence) {
        const langMatch = trimmed.match(/^```([^\s`]*)/);
        const lang = langMatch ? langMatch[1] : "";
        const candidate = current ? current + "\n" + line : line;
        if (candidate.length + 4 > effectiveLimit) {
          if (current) {
            chunks.push(current);
            current = "";
          }
          if (line.length + 4 > effectiveLimit) {
            chunks.push(line);
          } else {
            current = line;
          }
        } else {
          current = candidate;
        }
        inCodeBlock = true;
        codeBlockLang = lang;
      } else {
        const candidate = current ? current + "\n" + line : line;
        if (candidate.length > effectiveLimit) {
          if (current) {
            chunks.push(current);
            current = "";
          }
          if (line.length > effectiveLimit) {
            let remaining = line;
            while (remaining.length > effectiveLimit) {
              chunks.push(remaining.slice(0, effectiveLimit));
              remaining = remaining.slice(effectiveLimit);
            }
            current = remaining;
          } else {
            current = line;
          }
        } else {
          current = candidate;
        }
      }
    } else {
      if (isFence) {
        const candidate = current ? current + "\n" + line : line;
        if (candidate.length > effectiveLimit) {
          if (current) {
            chunks.push(closeBlock(current));
          }
          current = "";
        } else {
          current = candidate;
        }
        inCodeBlock = false;
        codeBlockLang = "";
      } else {
        const candidate = current ? current + "\n" + line : line;
        if (candidate.length + 4 > effectiveLimit) {
          if (current) {
            chunks.push(closeBlock(current));
            current = "";
          }
          const reopenFence = "```" + codeBlockLang;
          const reopened = reopenFence + "\n" + line;
          if (reopened.length + 4 > effectiveLimit) {
            const fenceOverhead = reopenFence.length + 1 + 4;
            const maxSlice = Math.max(1, effectiveLimit - fenceOverhead);
            let remaining = line;
            while (remaining.length > maxSlice) {
              const slice = remaining.slice(0, maxSlice);
              chunks.push(reopenFence + "\n" + slice + "\n```");
              remaining = remaining.slice(maxSlice);
            }
            current = reopenFence + (remaining ? "\n" + remaining : "");
          } else {
            current = reopened;
          }
        } else {
          current = candidate;
        }
      }
    }
  }
  if (current) {
    if (inCodeBlock) {
      chunks.push(closeBlock(current));
    } else {
      chunks.push(current);
    }
  }
  return chunks;
}
var init_markdown = __esm({
  "src/slack/markdown.ts"() {
    "use strict";
  }
});

export {
  currentInteraction,
  init_run,
  renderMermaidToPng,
  replaceMermaidBlocks,
  extractFileSections,
  replaceFileSections,
  formatSlackText,
  chunkText,
  init_markdown
};
//# sourceMappingURL=chunk-DVO3UVFS.mjs.map