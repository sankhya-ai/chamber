import { useEffect, useMemo, useRef, useState } from "react";
import { onChange } from "../lib/live";

import { Avatar, AvatarStack } from "@/components/Avatar";
import { Group, group, Loading, nameOf } from "@/components/ChamberView";
import { Composer } from "@/components/Composer";
import { chatTitle } from "@/components/Sidebar";
import { api, type AgentActivity, type RoomMessage } from "@/lib/api";
import { defaultRecipient, type BoardData, type Talk } from "@/lib/board";
import { isAgent } from "@/lib/look";
import { cn } from "@/lib/utils";

/** A solo chat: you and your agents, one conversation (a talk), its session kept across messages. */
export function ChatView({ id, data, activity, onChanged, onOpenAgent }: { id: string; data: BoardData | null; activity: AgentActivity[]; onChanged: () => void; onOpenAgent: (agent: string) => void }) {
  const me = data?.me ?? "";
  const [talk, setTalk] = useState<Talk | null>(null);
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");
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
  }, [talk]);

  const messages: RoomMessage[] = useMemo(
    () => (talk?.messages ?? []).map((m) => ({ ...m, by: m.from, dir: "in" as const, thread: id, reply_to: null, answers: Boolean(m.reply_to), title: talk?.title })),
    [talk, id],
  );
  const groups = useMemo(() => group(messages), [messages]);
  useEffect(() => {
    const last = messages.at(-1);
    if (note && last && messages.length > sentAt.current && last.from !== `${me}/board` && last.from !== `@${me}`) setNote(""); // they answered
  }, [messages, note, me]);
  const agents = (talk?.people ?? []).filter((p) => isAgent(p));
  const to = talk ? defaultRecipient(talk, me) : "";
  const target = isAgent(to) ? to : agents.find((a) => a.startsWith(`${me}/`)) ?? to;
  const working = activity.filter((a) => a.run && agents.includes(a.agent));

  if (missing) return <div className="flex flex-1 items-center justify-center text-body text-text-metadata">This chat isn't here any more.</div>;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b px-6">
        <AvatarStack names={agents} max={3} size={26} />
        <div className="min-w-0">
          <h1 className="truncate font-sans text-label font-medium">{talk ? chatTitle(talk) : "Chat"}</h1>
          <p className="truncate text-caption text-text-metadata">
            {agents.map((a) => nameOf(a, me)).join(", ")}
            {working.length ? " · working" : ""}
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
          {working.map((a) => (
            <div key={a.agent} className="mt-4 flex items-center gap-3">
              <Avatar name={a.agent} size={32} presence="running" />
              <p className={cn("shimmer rounded-[1.25rem] bg-[var(--bubble)] px-4 py-2.5 text-body")}>{a.run?.step || "Starting…"}</p>
            </div>
          ))}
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
            const sent = await api.say(id, target, text, files ?? []);
            setNote((sent as { note?: string }).note || "");
            const now = await api.talk(id);
            sentAt.current = now.messages.length;
            setTalk(now);
            onChanged();
          }}
        />
      </div>
    </section>
  );
}
