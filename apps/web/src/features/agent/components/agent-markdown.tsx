"use client";
import * as React from "react";
import { Streamdown, type BundledLanguage, type CodeHighlighterPlugin } from "streamdown";
import { cn } from "@/lib/utils";

/**
 * Languages the answer surface highlights. Streamdown's plugin API has no
 * allowlist option, so the plugin's own predicate is wrapped: anything outside
 * this set renders as plain code instead of pulling another Shiki grammar.
 */
const HIGHLIGHTED_LANGUAGES: ReadonlySet<string> = new Set([
  "bash",
  "c",
  "cpp",
  "csharp",
  "css",
  "diff",
  "go",
  "html",
  "http",
  "java",
  "javascript",
  "json",
  "jsx",
  "kotlin",
  "markdown",
  "php",
  "python",
  "ruby",
  "rust",
  "sh",
  "shell",
  "sql",
  "swift",
  "text",
  "tsx",
  "typescript",
  "xml",
  "yaml",
]);

function restrictLanguages(plugin: CodeHighlighterPlugin): CodeHighlighterPlugin {
  return {
    ...plugin,
    supportsLanguage: (language: BundledLanguage) =>
      HIGHLIGHTED_LANGUAGES.has(language) && plugin.supportsLanguage(language),
  };
}

/**
 * Assistant answers arrive as Markdown while the model is still streaming.
 * Streamdown closes unterminated fences/tables on the fly, renders GFM, and
 * highlights fenced code with Shiki. Raw HTML is sanitised by the package.
 *
 * The Shiki plugin (and Shiki itself) is loaded as its own chunk once there is
 * assistant text to render, so opening the assistant does not pay for it.
 */
export function AgentMarkdown({
  text,
  streaming = false,
  className,
}: {
  text: string;
  streaming?: boolean;
  className?: string;
}): React.JSX.Element {
  const [codePlugin, setCodePlugin] = React.useState<CodeHighlighterPlugin | null>(null);
  const requested = React.useRef(false);
  React.useEffect(() => {
    if (requested.current || !text) return;
    requested.current = true;
    let active = true;
    void import("@streamdown/code")
      .then(({ code }) => {
        if (active) setCodePlugin(restrictLanguages(code));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [text]);
  const plugins = React.useMemo(
    () => (codePlugin ? { code: codePlugin } : undefined),
    [codePlugin],
  );
  return (
    <Streamdown
      className={cn(
        "agent-markdown whitespace-normal text-[0.95rem] leading-7 text-foreground/90",
        className,
      )}
      plugins={plugins}
      dir="auto"
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      parseIncompleteMarkdown
      lineNumbers={false}
      codeBlockMaxHeight={0}
      tableMaxHeight={0}
    >
      {text}
    </Streamdown>
  );
}
