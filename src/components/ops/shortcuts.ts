// The one list of keyboard shortcuts: the sheet renders it, and each page wires its own subset.
export const SHORTCUT_GROUPS: { title: string; items: { keys: string[]; label: string }[] }[] = [
  {
    title: "Anywhere in the console",
    items: [
      { keys: ["?"], label: "Show this sheet" },
      { keys: ["g", "q"], label: "Go to the queue" },
      { keys: ["g", "m"], label: "Go to metrics" },
      { keys: ["g", "r"], label: "Go to brand rules" },
      { keys: ["g", "e"], label: "Go to evals" },
      { keys: ["n"], label: "Simulate a customer" },
    ],
  },
  {
    title: "Queue",
    items: [
      { keys: ["j"], label: "Next conversation" },
      { keys: ["k"], label: "Previous conversation" },
      { keys: ["Enter"], label: "Open the selected conversation" },
      { keys: ["/"], label: "Search AWB or NDR id" },
      { keys: ["1"], label: "…to 5: switch saved view" },
    ],
  },
  {
    title: "Conversation",
    items: [
      { keys: ["t"], label: "Take over (pause the bot)" },
      { keys: ["h"], label: "Hand back to the bot" },
      { keys: ["r"], label: "Show or hide AI reasoning" },
      { keys: ["Esc"], label: "Back to the queue" },
    ],
  },
];
