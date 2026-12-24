"use client";

// Right-hand panel of a conversation: shipment and outcome, the audit timeline, and replay.
// Shared by the desk view and judge mode.
import type { ConversationDetail } from "@/lib/ops/types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LedgerSection, OutcomeSection, ShipmentSection } from "./ShipmentPanel";
import { Replay } from "./Replay";
import { Timeline } from "./Timeline";

export type InsightTab = "details" | "timeline" | "replay";

export function InsightPanel({ d, tab, onTab, className }: { d: ConversationDetail; tab: InsightTab; onTab: (t: InsightTab) => void; className?: string }) {
  return (
    <Tabs value={tab} onValueChange={(v) => onTab(v as InsightTab)} className={className}>
      <TabsList className="sticky top-0 z-[3] bg-surface">
        <TabsTrigger value="details">Shipment</TabsTrigger>
        <TabsTrigger value="timeline">
          Timeline <span className="num rounded bg-subtle px-1 text-[10.5px] text-ink-3">{d.events.length}</span>
        </TabsTrigger>
        <TabsTrigger value="replay">Replay</TabsTrigger>
      </TabsList>
      <TabsContent value="details">
        <OutcomeSection d={d} />
        <ShipmentSection d={d} />
        <LedgerSection writes={d.tmsWrites} />
      </TabsContent>
      <TabsContent value="timeline" className="p-4">
        <Timeline events={d.events} />
      </TabsContent>
      <TabsContent value="replay" className="p-4">
        <Replay events={d.events} messages={d.messages} />
      </TabsContent>
    </Tabs>
  );
}
