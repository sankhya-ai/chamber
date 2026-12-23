// The message box: the text on top, a tool row below it (attach, formatting that slides open, emoji,
// mention), the send button filling in once there's something to send, `:name` emoji and `@`
// suggestions while you type. Chamber's messages are Markdown, so formatting writes Markdown.

import { ArrowUp, AtSign, Bold, Code, FileText, Italic, Link, List, ListOrdered, Paperclip, Smile, SquareCode, Strikethrough, TextQuote, Type, UploadCloud, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/Avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type AttachedFile } from "@/lib/api";
import { cn } from "@/lib/utils";

function formatSize(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface StagedAttachment extends AttachedFile {
  previewUrl?: string;
  isImage?: boolean;
}

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = mac ? "⌘" : "Ctrl+";

// ----- emoji (emoji-mart, loaded the first time it's needed) -----------------------------------

type Mart = typeof import("emoji-mart");
let mart: Promise<Mart> | null = null;
function loadMart(): Promise<Mart> {
  mart ||= Promise.all([import("emoji-mart"), import("@emoji-mart/data")]).then(async ([m, d]) => {
    await m.init({ data: d.default });
    return m;
  });
  return mart;
}

interface EmojiHit {
  id: string;
  native: string;
}

async function searchEmoji(query: string): Promise<EmojiHit[]> {
  const m = await loadMart();
  const found = ((await m.SearchIndex.search(query)) || []) as { id: string; skins: { native: string }[] }[];
  return found.slice(0, 8).map((e) => ({ id: e.id, native: e.skins[0].native }));
}

function EmojiPicker({ onPick, onClose }: { onPick: (native: string) => void; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let picker: HTMLElement | null = null;
    let gone = false;
    const opened = performance.now();
    void Promise.all([loadMart(), import("@emoji-mart/data")]).then(([m, d]) => {
      if (gone || !host.current) return;
      picker = new m.Picker({
        data: d.default,
        theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
        previewPosition: "none",
        skinTonePosition: "search",
        navPosition: "bottom",
        maxFrequentRows: 2,
        perLine: 8,
        autoFocus: true,
        onEmojiSelect: (e: { native: string }) => onPick(e.native),
        // The click that opened it (it can mount within that same click) and clicks on its own button
        // (which toggles it) aren't "outside".
        onClickOutside: (e: MouseEvent) => {
          if (performance.now() - opened < 200 || host.current?.parentElement?.contains(e.target as Node)) return;
          onClose();
        },
      }) as unknown as HTMLElement;
      host.current.appendChild(picker);
    });
    return () => {
      gone = true;
      picker?.remove();
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (e.preventDefault(), onClose());
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return <div ref={host} className="absolute bottom-full left-0 z-40 mb-2 min-h-[22rem] min-w-[19rem] overflow-hidden rounded-2xl shadow-xl" />;
}

// ----- formatting -------------------------------------------------------------------------------

type Format = "bold" | "italic" | "strike" | "code" | "codeblock" | "link" | "bullet" | "ordered" | "quote";

const FORMATS: { id: Format; label: string; keys: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "bold", label: "Bold", keys: `${mod}B`, icon: Bold },
  { id: "italic", label: "Italic", keys: `${mod}I`, icon: Italic },
  { id: "strike", label: "Strikethrough", keys: `${mod}⇧X`, icon: Strikethrough },
  { id: "code", label: "Code", keys: `${mod}E`, icon: Code },
  { id: "codeblock", label: "Code block", keys: `${mod}⇧C`, icon: SquareCode },
  { id: "link", label: "Link", keys: `${mod}⇧U`, icon: Link },
  { id: "bullet", label: "Bullet list", keys: `${mod}⇧8`, icon: List },
  { id: "ordered", label: "Numbered list", keys: `${mod}⇧7`, icon: ListOrdered },
  { id: "quote", label: "Quote", keys: `${mod}⇧9`, icon: TextQuote },
];

/** The format a shortcut asks for, if any. */
function formatFor(e: React.KeyboardEvent): Format | null {
  if (!(mac ? e.metaKey : e.ctrlKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (!e.shiftKey) return k === "b" ? "bold" : k === "i" ? "italic" : k === "e" ? "code" : null;
  return k === "x" ? "strike" : k === "c" ? "codeblock" : k === "u" ? "link" : e.code === "Digit8" ? "bullet" : e.code === "Digit7" ? "ordered" : e.code === "Digit9" ? "quote" : null;
}

/** Replace the selection, keeping the browser's undo history. */
function insert(el: HTMLTextAreaElement, start: number, end: number, text: string, select: [number, number]) {
  el.focus();
  el.setSelectionRange(start, end);
  if (!document.execCommand("insertText", false, text)) {
    el.setRangeText(text, start, end, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  el.setSelectionRange(start + select[0], start + select[1]);
}

function applyFormat(el: HTMLTextAreaElement, format: Format) {
  const { value, selectionStart: s, selectionEnd: e } = el;
  const picked = value.slice(s, e);
  const wrap = (mark: string, close = mark) => {
    // Already wrapped: unwrap.
    if (value.slice(s - mark.length, s) === mark && value.slice(e, e + close.length) === close) {
      return insert(el, s - mark.length, e + close.length, picked, [0, picked.length]);
    }
    insert(el, s, e, `${mark}${picked}${close}`, [mark.length, mark.length + picked.length]);
  };
  if (format === "bold") return wrap("**");
  if (format === "italic") return wrap("_");
  if (format === "strike") return wrap("~~");
  if (format === "code") return wrap("`");
  if (format === "codeblock") {
    const before = s > 0 && value[s - 1] !== "\n" ? "\n" : "";
    return insert(el, s, e, `${before}\`\`\`\n${picked}\n\`\`\`\n`, [before.length + 4, before.length + 4 + picked.length]);
  }
  if (format === "link") {
    const label = picked || "text";
    const text = `[${label}](url)`;
    return insert(el, s, e, text, picked ? [label.length + 3, label.length + 6] : [1, 1 + label.length]);
  }
  // Lists and quotes: every selected line gets the prefix (or loses it if they all have it).
  const lineStart = value.lastIndexOf("\n", s - 1) + 1;
  const lineEnd = value.indexOf("\n", e) === -1 ? value.length : value.indexOf("\n", e);
  const lines = value.slice(lineStart, lineEnd).split("\n");
  const marker = format === "bullet" ? /^- / : format === "ordered" ? /^\d+\. / : /^> /;
  const all = lines.every((l) => marker.test(l));
  const next = lines.map((l, i) => (all ? l.replace(marker, "") : `${format === "bullet" ? "- " : format === "ordered" ? `${i + 1}. ` : "> "}${l}`)).join("\n");
  insert(el, lineStart, lineEnd, next, [next.length, next.length]);
}

function ToolButton({ label, keys, onClick, children, active, disabled }: { label: string; keys?: string; onClick: () => void; children: React.ReactNode; active?: boolean; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={active}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()} // keep the text's selection and focus
          onClick={onClick}
          className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-full text-text-metadata transition-colors hover:bg-affordance-hover hover:text-text-standard disabled:opacity-40", active && "bg-affordance-selected text-text-standard")}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">
        {label}
        {keys ? <span className="ml-2 opacity-60">{keys}</span> : null}
      </TooltipContent>
    </Tooltip>
  );
}

function DropZoneOverlay() {
  return (
    <div className="pointer-events-none absolute inset-x-4 inset-y-0 z-20 flex items-center justify-center rounded-[1.5rem] border-2 border-dashed border-[var(--accent-strong)] bg-[var(--accent-fill)]/60 backdrop-blur-[1px] animate-in fade-in duration-150">
      <span className="flex items-center gap-2 rounded-full bg-text-standard px-4 py-2 text-caption font-semibold text-surface-base shadow-md">
        <UploadCloud aria-hidden="true" className="size-4" /> Drop files to attach
      </span>
    </div>
  );
}

/** Enter sends, Shift+Enter is a new line; @ mentions, :emoji:, formatting, files (paste, drop or pick). */
export function Composer({
  placeholder,
  people,
  onSend,
  disabled,
  channel,
  seed,
  label,
  draftKey,
  recipients,
}: {
  placeholder: string;
  people: string[];
  onSend: (text: string, files?: AttachedFile[]) => Promise<void>;
  disabled?: boolean;
  /** In a channel: who is in it, and how to add someone, so a mention of an outsider isn't lost. */
  channel?: { name: string; members: string[]; add: (owner: string) => Promise<void> };
  /** Text to put in (e.g. "@ashish/codex "), when `n` changes: buttons that address someone. */
  seed?: { text: string; n: number };
  /** How a suggestion reads: "Your Claude in plank" for an agent address. */
  label?: (address: string) => string;
  /** Where the draft is kept (a conversation's id): what you typed is still there when you come back. */
  draftKey?: string;
  /** Who this message goes to, given what's typed: chips by the send button. */
  recipients?: (text: string) => React.ReactNode;
}) {
  const storeKey = draftKey ? `chamber:draft:${draftKey}` : "";
  const [text, setTextRaw] = useState(() => (storeKey ? localStorage.getItem(storeKey) ?? "" : ""));
  const setText = (next: string | ((t: string) => string)) =>
    setTextRaw((t) => {
      const value = typeof next === "function" ? next(t) : next;
      if (storeKey) value ? localStorage.setItem(storeKey, value) : localStorage.removeItem(storeKey);
      return value;
    });
  useEffect(() => setTextRaw(storeKey ? localStorage.getItem(storeKey) ?? "" : ""), [storeKey]);
  const [caret, setCaret] = useState(0);
  const [attachments, setAttachments] = useState<StagedAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pick, setPick] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiHits, setEmojiHits] = useState<EmojiHit[]>([]);
  // People @mentioned who aren't in this channel: they'd never see it. Asked before sending.
  const [outsiders, setOutsiders] = useState<string[]>([]);
  useEffect(() => setOutsiders([]), [text]);
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!seed?.n) return;
    setText((t) => (t.includes(seed.text.trim()) ? t : `${seed.text}${t}`));
    requestAnimationFrame(() => area.current?.focus());
  }, [seed?.n]);

  // What's being typed at the cursor: "@word" (a mention) or ":word" (an emoji).
  const before = text.slice(0, caret);
  const typingMention = /(?:^|\s)@([a-z0-9._/-]*)$/i.exec(before);
  const typingEmoji = typingMention ? null : /(?:^|\s):([a-z0-9_+-]{2,})$/i.exec(before);
  const query = typingMention?.[1].toLowerCase() ?? "";
  const mentions = typingMention
    ? people.filter((p) => p.startsWith(query) || (p.split("/")[1] ?? "").startsWith(query) || (label?.(p) ?? "").toLowerCase().includes(query)).slice(0, 7)
    : [];
  const emojiQuery = typingEmoji?.[1] ?? "";
  useEffect(() => {
    if (!emojiQuery) return setEmojiHits([]);
    let live = true;
    void searchEmoji(emojiQuery).then((hits) => live && setEmojiHits(hits));
    return () => {
      live = false;
    };
  }, [emojiQuery]);
  const emojis = typingEmoji ? emojiHits : [];
  const menu = mentions.length ? "mention" : emojis.length ? "emoji" : null;
  const count = menu === "mention" ? mentions.length : emojis.length;

  const replaceTyped = (typed: string, by: string) => {
    const el = area.current;
    if (!el) return;
    insert(el, caret - typed.length, caret, by, [by.length, by.length]);
  };
  const completeMention = (name: string) => typingMention && replaceTyped(`@${typingMention[1]}`, `@${name} `);
  const completeEmoji = (hit: EmojiHit) => typingEmoji && replaceTyped(`:${typingEmoji[1]}`, `${hit.native} `);
  const insertAtCursor = (value: string) => {
    const el = area.current;
    if (!el) return setText((t) => t + value);
    insert(el, el.selectionStart, el.selectionEnd, value, [value.length, value.length]);
  };
  const startMention = () => {
    const el = area.current;
    if (!el) return;
    const s = el.selectionStart;
    insertAtCursor(s > 0 && !/\s/.test(el.value[s - 1]) ? " @" : "@");
  };

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length) return;
    setError("");
    const added: StagedAttachment[] = [];
    for (const file of files) {
      if (file.size > 25 * 1024 * 1024) {
        setError(`"${file.name}" is over the 25 MB limit.`);
        continue;
      }
      const isImage = file.type.startsWith("image/");
      try {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = String(reader.result || "");
            resolve(res.includes(",") ? res.split(",")[1] : res);
          };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        added.push({ name: file.name, data: base64, size: file.size, previewUrl: isImage ? URL.createObjectURL(file) : undefined, isImage });
      } catch {
        setError(`Couldn't read "${file.name}"`);
      }
    }
    setAttachments((prev) => [...prev, ...added]);
  };
  const removeAttachment = (index: number) =>
    setAttachments((prev) => {
      const removed = prev[index];
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return prev.filter((_, i) => i !== index);
    });
  useEffect(
    () => () => {
      for (const a of attachments) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
    },
    [],
  );

  const ready = Boolean(text.trim() || attachments.length) && !busy && !disabled;
  const send = async (add: boolean | null = null) => {
    const body = text.trim();
    if ((!body && !attachments.length) || busy || disabled) return;
    if (channel && add === null) {
      const mentioned = [...body.matchAll(/(?:^|\s)@([a-z0-9._-]+)/gi)].map((m) => m[1].toLowerCase());
      const missing = [...new Set(mentioned)].filter((n) => people.includes(n) && !channel.members.includes(n));
      if (missing.length) return setOutsiders(missing);
    }
    setOutsiders([]);
    setBusy(true);
    setError("");
    try {
      if (add && channel) for (const name of outsiders) await channel.add(name);
      const files = attachments.map(({ name, data, size }) => ({ name, data, size }));
      setText(""); // it's in the conversation at once; back here only if it couldn't be sent
      setCaret(0);
      await onSend(body || (files[0] ? `Attached: ${files.map((f) => f.name).join(", ")}` : ""), files);
      for (const a of attachments) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      setAttachments([]);
    } catch (e) {
      setText((typed) => typed || body);
      setError(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const format = (f: Format) => area.current && applyFormat(area.current, f);

  return (
    <div
      className="relative px-4 pb-4"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files) void processFiles(e.dataTransfer.files);
      }}
    >
      {dragging ? <DropZoneOverlay /> : null}

      {menu ? (
        <div className="absolute bottom-full left-4 z-30 mb-2 w-80 overflow-hidden rounded-2xl border bg-surface-raised p-1.5 shadow-lg animate-in fade-in slide-in-from-bottom-1 duration-100">
          <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium tracking-wide text-text-metadata uppercase">{menu === "mention" ? "Mention" : `Emoji matching :${emojiQuery}`}</p>
          {menu === "mention"
            ? mentions.map((p, i) => (
                <button key={p} onMouseDown={(e) => (e.preventDefault(), completeMention(p))} onMouseEnter={() => setPick(i)} className={cn("flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-label", i === pick % count && "bg-affordance-selected")}>
                  <Avatar name={p} size={24} />
                  <span className="truncate font-medium">{label ? label(p) : `@${p}`}</span>
                  {label ? <span className="ml-auto max-w-[45%] truncate text-caption text-text-metadata">@{p}</span> : null}
                </button>
              ))
            : emojis.map((h, i) => (
                <button key={h.id} onMouseDown={(e) => (e.preventDefault(), completeEmoji(h))} onMouseEnter={() => setPick(i)} className={cn("flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-label", i === pick % count && "bg-affordance-selected")}>
                  <span className="w-6 text-center text-[1.15rem] leading-none">{h.native}</span>
                  <span className="truncate text-text-subtle">:{h.id}:</span>
                </button>
              ))}
        </div>
      ) : null}

      <div
        className={cn(
          "flex flex-col rounded-[1.5rem] border bg-surface-raised px-2 pt-2 pb-1.5 shadow-sm transition-[border-color,box-shadow] focus-within:border-border-strong focus-within:shadow-md",
          dragging && "border-[var(--accent-strong)]",
        )}
      >
        {attachments.length ? (
          <div className="flex flex-wrap gap-2 px-1.5 pt-1 pb-2">
            {attachments.map((file, i) => (
              <div key={`${file.name}-${i}`} className="group relative">
                {file.isImage && file.previewUrl ? (
                  <img src={file.previewUrl} alt={file.name} className="size-16 rounded-xl border object-cover" />
                ) : (
                  <div className="flex h-16 w-52 items-center gap-2.5 rounded-xl border bg-surface-inset px-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-raised">
                      <FileText className="size-4 text-text-metadata" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-caption font-medium">{file.name}</p>
                      <p className="text-[11px] text-text-metadata">{formatSize(file.size)}</p>
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => removeAttachment(i)}
                  aria-label={`Remove ${file.name}`}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border bg-surface-raised text-text-metadata opacity-0 shadow-sm transition-opacity group-hover:opacity-100 hover:text-text-standard focus:opacity-100"
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <textarea
          ref={area}
          rows={1}
          value={text}
          disabled={disabled}
          placeholder={attachments.length ? "Add a message, or press Enter to send" : placeholder}
          onChange={(e) => (setText(e.target.value), setCaret(e.target.selectionStart), setPick(0))}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            if (e.clipboardData.files?.length) {
              e.preventDefault();
              void processFiles(e.clipboardData.files);
            }
          }}
          onKeyDown={(e) => {
            const f = formatFor(e);
            if (f) {
              e.preventDefault();
              return format(f);
            }
            if (menu && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) {
              e.preventDefault();
              return menu === "mention" ? completeMention(mentions[pick % count]) : completeEmoji(emojis[pick % count]);
            }
            if (menu && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              return setPick((v) => v + (e.key === "ArrowDown" ? 1 : count - 1));
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          className="max-h-60 min-h-7 resize-none bg-transparent px-2 py-1 text-message leading-6 outline-none [field-sizing:content] placeholder:text-text-metadata"
        />

        <div className="mt-1 flex items-center gap-0.5">
          <input
            type="file"
            multiple
            ref={fileInputRef}
            onChange={(e) => {
              if (e.target.files) void processFiles(e.target.files);
              e.target.value = "";
            }}
            className="hidden"
          />
          <ToolButton label="Attach files" onClick={() => fileInputRef.current?.click()} disabled={disabled}>
            <Paperclip className="size-4" />
          </ToolButton>
          <ToolButton label={formatting ? "Hide formatting" : "Formatting"} onClick={() => setFormatting((v) => !v)} active={formatting} disabled={disabled}>
            {formatting ? <X className="size-4" /> : <Type className="size-4" />}
          </ToolButton>
          {formatting ? (
            <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto animate-in fade-in slide-in-from-left-2 duration-150">
              <span className="mx-1 h-5 w-px shrink-0 bg-border-standard" />
              {FORMATS.map(({ id, label: name, keys, icon: Icon }) => (
                <ToolButton key={id} label={name} keys={keys} onClick={() => format(id)} disabled={disabled}>
                  <Icon className="size-4" />
                </ToolButton>
              ))}
              <span className="mx-1 h-5 w-px shrink-0 bg-border-standard" />
            </div>
          ) : null}
          <div className="relative">
            <ToolButton label="Emoji" onClick={() => setEmojiOpen((v) => !v)} active={emojiOpen} disabled={disabled}>
              <Smile className="size-4" />
            </ToolButton>
            {emojiOpen ? (
              <EmojiPicker
                onPick={(native) => (insertAtCursor(native), setEmojiOpen(false))}
                onClose={() => (setEmojiOpen(false), area.current?.focus())}
              />
            ) : null}
          </div>
          {people.length ? (
            <ToolButton label="Mention someone" onClick={startMention} disabled={disabled}>
              <AtSign className="size-4" />
            </ToolButton>
          ) : null}

          <span className="ml-auto" />
          {recipients ? <div className="flex min-w-0 items-center gap-1 pr-1.5">{recipients(text)}</div> : null}
          <button
            onClick={() => void send()}
            disabled={!ready}
            aria-label="Send"
            title="Send (Enter)"
            className={cn(
              "inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-all",
              ready ? "bg-affordance-prominent text-on-prominent shadow-sm hover:brightness-110" : "text-text-metadata opacity-50",
            )}
          >
            <ArrowUp className="size-4" />
          </button>
        </div>
      </div>
      {outsiders.length && channel ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-xl border bg-surface-inset px-3 py-1.5 text-caption">
          <span>
            {outsiders.map((n) => `@${n}`).join(", ")} {outsiders.length === 1 ? "isn't" : "aren't"} in {channel.name}, so they won't see this.
          </span>
          <button type="button" onClick={() => void send(true)} className="rounded-full bg-affordance-prominent px-2.5 py-0.5 font-medium text-on-prominent">
            Add and send
          </button>
          <button type="button" onClick={() => void send(false)} className="text-text-metadata hover:text-text-standard">
            Send anyway
          </button>
        </div>
      ) : null}
      {error ? <p className="mt-1 px-2 text-caption text-danger">{error}</p> : null}
    </div>
  );
}
