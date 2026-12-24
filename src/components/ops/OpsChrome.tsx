"use client";

// Client chrome shared by every ops page: global shortcuts, the shortcuts sheet and the
// "simulate a customer" dialog. Pages talk to it through the exported open functions.
import { createContext, use, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/primitives";
import { SimulateForm } from "@/components/demo/SimulateForm";
import { SHORTCUT_GROUPS } from "./shortcuts";
import { useHotkeys } from "./useHotkeys";

interface Chrome {
  openShortcuts: () => void;
  openSimulate: () => void;
}
const ChromeContext = createContext<Chrome>({ openShortcuts: () => {}, openSimulate: () => {} });
export const useChrome = () => use(ChromeContext);

export function OpsChrome({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [sheet, setSheet] = useState(false);
  const [simulate, setSimulate] = useState(false);

  useHotkeys({
    "?": () => setSheet(true),
    "g q": () => router.push("/ops"),
    "g m": () => router.push("/ops/metrics"),
    "g r": () => router.push("/ops/rules"),
    "g e": () => router.push("/ops/evals"),
    n: () => setSimulate(true),
  });

  return (
    <ChromeContext value={{ openShortcuts: () => setSheet(true), openSimulate: () => setSimulate(true) }}>
      <TooltipProvider delayDuration={150}>
        {children}
        <Dialog open={sheet} onOpenChange={setSheet}>
          <DialogContent title="Keyboard shortcuts" description="Single keys work whenever you're not typing in a field." wide>
            <div className="grid gap-6 sm:grid-cols-2">
              {SHORTCUT_GROUPS.map((g) => (
                <section key={g.title} className={g.title.startsWith("Anywhere") ? "sm:col-span-2" : undefined}>
                  <h3 className="mb-2 text-xs font-medium text-ink-3">{g.title}</h3>
                  <ul className={g.title.startsWith("Anywhere") ? "grid gap-x-6 sm:grid-cols-2" : undefined}>
                    {g.items.map((it) => (
                      <li key={it.label} className="flex items-center justify-between gap-3 border-b border-line py-1.5 text-[13px] last:border-0">
                        <span className="text-ink-2">{it.label}</span>
                        <span className="flex items-center gap-1">
                          {it.keys.map((k, i) => (
                            <span key={k} className="flex items-center gap-1">
                              {i > 0 && <span className="text-[10px] text-ink-3">then</span>}
                              <Kbd>{k}</Kbd>
                            </span>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </DialogContent>
        </Dialog>
        <Dialog open={simulate} onOpenChange={setSimulate}>
          <DialogContent title="Simulate a customer" description="Creates a real failed delivery in the TMS sandbox, then opens judge mode: the customer chat beside this console's live view of it.">
            <SimulateForm compact onStarted={() => setSimulate(false)} />
          </DialogContent>
        </Dialog>
      </TooltipProvider>
    </ChromeContext>
  );
}
