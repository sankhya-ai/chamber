import { useEffect, useMemo, useRef, useState } from "react";
import { onChange } from "../lib/live";

import { AvatarStack } from "@/components/Avatar";
import { Group, group, Loading, nameOf } from "@/components/ChamberView";
import { Composer } from "@/components/Composer";
import { draftMessage, PendingRows, useSending } from "@/components/PendingRows";
import { chatTitle } from "@/components/Sidebar";
import { api, type Pending, type RoomMessage } from "@/lib/api";
import { defaultRecipient, type BoardData, type Talk } from "@/lib/board";
import { isAgent } from "@/lib/look";

/** A solo chat: you and your agents, one conversation (a talk), its session kept across messages. */
export function ChatView({ id, data, pending, onChanged, onOpenAgent }: { id: string; data: BoardData | null; pending: Pending[]; onChanged: () => void; onOpenAgent: (agent: string) => void }) {
  const me = data?.me ?? "";
  const [talk, setTalk] = useState<Talk | null>(null);
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<RoomMessage | null>(null);
  const { begin, rows } = useSending(pending.filter((p) => p.thread === id));
  const sentAt = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    let alive = true;
    setTalk(null);
    setMissing(false);
    const load = () =>
      api.talk(id).then(
        (t) => alive && setTalk((prev) => (JSON.stringify(prev) === JSON.stringify(t) ? prev : t)),
        () => alive && setMissing(true),
      );
    void load();
    const stop = onChange(["messages"], () => void load());
    return () => {
      alive = false;
      stop();
    };
  }, [id]);
  useEffect(() => {
    if (stick.current) end.current?.scrollIntoView({ block: "end" });
  }, [talk, draft, rows.length]);

  const messages: RoomMessage[] = useMemo(
    () => [...(talk?.messages ?? []).map((m) => ({ ...m, by: m.from, dir: "in" as const, thread: id, reply_to: null, answers: Boolean(m.reply_to), title: talk?.title })), ...(draft ? [draft] : [])],
    [talk, id, draft],
  );
  const groups = useMemo(() => group(messages), [messages]);
  useEffect(() => {
    const last = messages.at(-1);
    if (note && last && messages.length > sentAt.current && last.from !== `${me}/board` && last.from !== `@${me}`) setNote(""); // they answered
  }, [messages, note, me]);
  const agents = (talk?.people ?? []).filter((p) => isAgent(p));
  const to = talk ? defaultRecipient(talk, me) : "";
  const target = isAgent(to) ? to : agents.find((a) => a.startsWith(`${me}/`)) ?? to;

  if (missing) return <div className="flex flex-1 items-center justify-center text-body text-text-metadata">This chat isn't here any more.</div>;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b px-6">
        <AvatarStack names={agents} max={3} size={26} />
        <div className="min-w-0">
          <h1 className="truncate font-sans text-label font-medium">{talk ? chatTitle(talk) : "Chat"}</h1>
          <p className="truncate text-caption text-text-metadata">
            {agents.map((a) => nameOf(a, me)).join(", ")}
            {rows.some((p) => p.phase === "thinking") ? " · working" : ""}
          </p>
        </div>
      </header>
      <div
        className="scroll-thin flex-1 overflow-y-auto [mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="mx-auto flex max-w-[52rem] flex-col px-6 pt-6 pb-2">
          {talk === null ? <Loading /> : groups.map((g) => <Group key={g.items[0].id} group={g} me={me} all={messages} onOpenAgent={onOpenAgent} quotes={false} />)}
          <PendingRows rows={rows} me={me} />
          <div ref={end} className="h-12 shrink-0" />
        </div>
      </div>
      <div className="mx-auto w-full max-w-[54rem] px-2">
        {note ? <p className="mx-4 mb-2 text-caption text-text-metadata">{note}</p> : null}
        <Composer
          placeholder={target ? `Message ${nameOf(target, me)}` : "Message"}
          people={[]}
          disabled={!talk}
          onSend={async (text, files) => {
            stick.current = true;
            const sentOff = begin(isAgent(target) ? [target] : []);
            setDraft(draftMessage(text, `${me}/board`, target, files));
            try {
              const sent = (await api.say(id, target, text, files ?? [])) as { how?: string; note?: string };
              setNote(sent.how === "refused" ? sent.note || "" : "");
              const now = await api.talk(id);
              sentAt.current = now.messages.length;
              setTalk(now);
              onChanged();
              sentOff(sent.how === "refused");
            } catch (e) {
              sentOff(true);
              throw e;
            } finally {
              setDraft(null);
            }
          }}
        />
      </div>
    </section>
  );
}
