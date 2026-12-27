"use client";

import { PostGroup, STATUS_META, formatTime, thumbnailUrl } from "../types";
import { ProviderIcon } from "./ProviderIcon";
import { Panel } from "./Panel";
import { X as XIcon } from "@phosphor-icons/react/dist/ssr";

type Props = {
  groups: PostGroup[];
  anchorRect: DOMRect;
  supabaseUrl: string;
  asSheet: boolean;
  onCardClick: (group: PostGroup, rect: DOMRect) => void;
  onClose: () => void;
};

export function DayOverflowPanel({ groups, anchorRect, supabaseUrl, asSheet, onCardClick, onClose }: Props) {
  const style: React.CSSProperties = {
    top: Math.max(8, Math.min(anchorRect.bottom + 4, window.innerHeight - 300)),
    left: Math.max(4, Math.min(anchorRect.left, window.innerWidth - 240)),
    width: 232,
  };

  function handleRowClick(e: React.MouseEvent, group: PostGroup) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    onClose();
    setTimeout(() => onCardClick(group, rect), 0);
  }

  return (
    <Panel label={`${groups.length} posts`} style={style} asSheet={asSheet} onClose={onClose}>
      <div className="px-3 py-1 border-b border-white/[0.06] flex items-center justify-between">
        <span className="text-xs text-white/60 font-medium">{groups.length} posts</span>
        <button onClick={onClose} aria-label="Close" className="-mr-2 flex h-10 w-10 items-center justify-center md:h-7 md:w-7 text-white/60 hover:text-white/90 transition-colors">
          <XIcon className="w-3.5 h-3.5" weight="bold" />
        </button>
      </div>
      <div className="md:max-h-64 md:overflow-y-auto divide-y divide-white/[0.04]">
        {groups.map(group => {
          const providers = [...new Set(group.posts.map(p => (p.provider || "").toLowerCase()))];
          const thumb = thumbnailUrl(group.thumbnail_path, supabaseUrl);
          const status = STATUS_META[group.status] ?? STATUS_META.scheduled;
          return (
            <button key={group.groupId} onClick={e => handleRowClick(e, group)} className="w-full flex items-center gap-2.5 px-3 py-2.5 hover:bg-white/[0.04] transition-colors text-left">
              <div className="w-7 h-7 rounded shrink-0 overflow-hidden bg-white/10">
                {thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full bg-white/5" />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm md:text-[11px] text-white/80 truncate">{group.title || "Untitled"}</p>
                <div className="flex items-center gap-1 mt-0.5">
                  {providers.slice(0, 3).map(p => <ProviderIcon key={p} provider={p} className="w-3 h-3" />)}
                  <span className="text-xs md:text-[9px] text-white/60 ml-0.5">{formatTime(group.scheduled_for)}</span>
                </div>
              </div>
              <span title={status.label} className={`w-1.5 h-1.5 rounded-full shrink-0 ${status.dotClass}`} />
            </button>
          );
        })}
      </div>
    </Panel>
  );
}
