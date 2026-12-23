import { useEffect, useMemo, useRef, useState } from "react";
import { onChange } from "../lib/live";

import { AgentHeader } from "@/components/AgentHeader";
import { Avatar } from "@/components/Avatar";
import { Group, group, Loading, nameOf } from "@/components/ChamberView";
import { Composer } from "@/components/Composer";
import { draftMessage, PendingRows, useSending } from "@/components/PendingRows";
import { api, type AgentActivity, type Pending, type RoomMessage } from "@/lib/api";
import { type BoardData } from "@/lib/board";
import { cap, isAgent } from "@/lib/look";

/** A direct conversation with one agent or one person: one chat, nothing to file or sort. */
export function DirectView({ other, data, activity, pending, onChanged, onAgent }: { other: string; data: BoardData | null; activity: AgentActivity[]; pending: Pending[]; onChanged: () => void; onAgent?: (agent: string) => void }) {
  const me = data?.me ?? "";
  const agent = isAgent(other);
  const [messages, setMessages] = useState<RoomMessage[] | null>(null);
  const [note, setNote] = useState("");
  const { begin, rows } = useSending(pending.filter((p) => p.agent === other && !p.channel && (p.from === `${me}/board` || p.from === `@${me}`)));
  // The note under the box ("They'll get it when they're back.") is about the message you just sent:
  // it goes once they answer, or when you open another chat.
  const sentAt = useRef(0);
  useEffect(() => setNote(""), [other]);
  useEffect(() => {
    const last = messages?.at(-1);
    if (note && last && messages!.length > sentAt.current && last.from !== `${me}/board` && last.from !== `@${me}`) setNote("");
  }, [messages, note, me]);
  const [fresh, setFresh] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    let alive = true;
    setMessages(null);
    const load = (seen: boolean) =>
      api.direct(other, seen).then(
        (r) => alive && setMessages((prev) => (JSON.stringify(prev) === JSON.stringify(r.messages) ? prev : r.messages)),
        () => alive && setMessages((prev) => prev ?? []),
      );
    void load(true);
    const stop = onChange(["messages"], () => void load(!document.hidden));
    return () => {
      alive = false;
      stop();
    };
  }, [other]);
  useEffect(() => {
    if (stick.current) end.current?.scrollIntoView({ block: "end" });
  }, [messages, rows.length]);

  const groups = useMemo(() => group(messages ?? []), [messages]);
  const title = agent ? nameOf(other, me) : cap(other.replace(/^@/, ""));

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      {agent ? (
        <AgentHeader agent={other} data={data} activity={activity} fresh={fresh} onAgent={onAgent} onNewChat={() => (setFresh(true), setNote("Your next message starts a fresh session."))} />
      ) : (
        <div className="flex items-center gap-4 border-b px-6 py-5">
          <Avatar name={other.replace(/^@/, "")} size={44} />
          <h1 className="text-title">{title}</h1>
        </div>
      )}
      <div
        className="scroll-thin flex-1 overflow-y-auto [mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="mx-auto flex max-w-[52rem] flex-col px-6 pt-6 pb-2">
          {messages === null ? (
            <Loading />
          ) : !messages.length ? (
            <div className="py-16 text-center">
              <p className="text-heading">{agent ? `Ask ${title} anything` : `Say hi to ${title}`}</p>
              <p className="mx-auto mt-1.5 max-w-md text-body text-text-subtle">
                {agent
                  ? other.startsWith(`${me}/`)
                    ? "It works in the folder shown above, on this machine. If it's closed, Chamber starts it, and it answers here."
                    : "It answers from its owner's machine, as far as they allow."
                  : "Messages go to them and their agents can see them too."}
              </p>
            </div>
          ) : (
            groups.map((g) => <Group key={g.items[0].id} group={g} me={me} all={messages} onOpenAgent={() => undefined} quotes={false} />)
          )}
          <PendingRows rows={rows} me={me} />
          <div ref={end} className="h-12 shrink-0" />
        </div>
      </div>
      <div className="mx-auto w-full max-w-[54rem] px-2">
        {note ? <p className="mx-4 mb-2 text-caption text-text-metadata">{note}</p> : null}
        <Composer
            draftKey={`direct:${other}`}
          placeholder={`Message ${title}`}
          people={[]}
          onSend={async (text, files) => {
            stick.current = true;
            const sentOff = begin(agent ? [other] : []);
            setMessages((all) => [...(all ?? []), draftMessage(text, `${me}/board`, other, files)]);
            let sent;
            try {
              sent = await api.sayDirect(other, text, files ?? [], fresh);
            } catch (e) {
              sentOff(true);
              setMessages((all) => (all ?? []).filter((m) => !m.id.startsWith("sending:")));
              throw e;
            }
            setFresh(false);
            setNote(sent.held ? "They'll get it when they're back." : sent.how === "refused" ? sent.note || "" : "");
            const now = (await api.direct(other, true)).messages;
            sentAt.current = now.length;
            setMessages(now);
            onChanged();
            sentOff(sent.how === "refused" || sent.held);
          }}
        />
      </div>
    </section>
  );
}
