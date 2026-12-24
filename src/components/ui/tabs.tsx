"use client";

import * as T from "@radix-ui/react-tabs";
import clsx from "clsx";
import type { ComponentProps } from "react";

export const Tabs = T.Root;

export function TabsList({ className, ...rest }: ComponentProps<typeof T.List>) {
  return <T.List className={clsx("flex items-center gap-1 border-b border-line px-3", className)} {...rest} />;
}

export function TabsTrigger({ className, ...rest }: ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={clsx(
        "relative -mb-px inline-flex h-9 items-center gap-1.5 border-b-2 border-transparent px-2 text-[13px] font-medium text-ink-3 transition-colors hover:text-ink",
        "data-[state=active]:border-ink data-[state=active]:text-ink",
        className,
      )}
      {...rest}
    />
  );
}

export function TabsContent({ className, ...rest }: ComponentProps<typeof T.Content>) {
  return <T.Content className={clsx("outline-none", className)} {...rest} />;
}
