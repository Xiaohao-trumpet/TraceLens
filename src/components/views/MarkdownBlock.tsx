import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy } from "lucide-react";

interface MarkdownBlockProps {
  content: string;
  renderMarkdown: boolean;
}

const CodePreWrapper: React.FC<React.HTMLAttributes<HTMLPreElement>> = ({
  children,
  ...props
}) => {
  const [copied, setCopied] = useState(false);

  const extractText = (node: React.ReactNode): string => {
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(extractText).join("");
    if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
      return extractText(node.props.children);
    }
    return "";
  };

  const handleCopy = async () => {
    const text = extractText(children);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore
    }
  };

  return (
    <div className="relative group/code my-2">
      <button
        type="button"
        onClick={() => void handleCopy()}
        className="opacity-0 group-hover/code:opacity-100 transition-opacity absolute top-2 right-2 z-10 px-2 py-1 rounded-md text-[10px] font-mono-code bg-[var(--tl-surface)] hover:bg-[var(--tl-surface-subtle)] text-[var(--tl-text)] border border-[var(--tl-border-strong)] flex items-center gap-1 cursor-pointer"
      >
        {copied ? <Check className="w-3 h-3 text-[var(--tl-success)]" /> : <Copy className="w-3 h-3" />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
      <pre {...props}>{children}</pre>
    </div>
  );
};

export const MarkdownBlock: React.FC<MarkdownBlockProps> = ({
  content,
  renderMarkdown,
}) => {
  if (!content) return null;

  if (!renderMarkdown) {
    return (
      <pre className="font-mono-code text-[12.5px] leading-relaxed text-[var(--tl-text)] whitespace-pre-wrap break-words m-0">
        {content}
      </pre>
    );
  }

  return (
    <div className="prose-dark">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          pre: CodePreWrapper,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
