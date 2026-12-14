// PyroCam's OpenUI component library: the "spatial" components the model can stream into the
// webcam feed. The renderer for these lives in renderer.ts (canvas 2D, no DOM).
import { z } from "zod";
import { action, createLibrary, defineComponent } from "@openuidev/lang-core";
import { reactive } from "@openuidev/lang-core/runtime";

const comp = <T extends z.ZodRawShape>(name: string, props: T, description: string) =>
  defineComponent({ name, props: z.object(props), description, component: name });

export const TextContent = comp(
  "TextContent",
  { text: z.string(), size: z.enum(["small", "default", "large", "large-heavy"]).optional() },
  "A short line of text (max ~12 words).",
);
export const Stat = comp(
  "Stat",
  {
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    delta: z.string().optional(),
    trend: z.enum(["up", "down", "flat"]).optional(),
  },
  "A big KPI number with a label, e.g. Stat(\"Monthly cost\", \"$\" + cost, \"+12%\", \"up\").",
);
export const BarChart = comp(
  "BarChart",
  {
    labels: z.array(z.string()),
    values: z.array(z.number()),
    title: z.string().optional(),
    unit: z.string().optional(),
  },
  "Vertical bar chart, up to 7 bars. values may be reactive expressions.",
);
export const LineChart = comp(
  "LineChart",
  {
    labels: z.array(z.string()),
    values: z.array(z.number()),
    title: z.string().optional(),
    unit: z.string().optional(),
  },
  "A trend line over time, up to 12 points.",
);
export const Gauge = comp(
  "Gauge",
  { label: z.string(), value: z.number(), max: z.number(), unit: z.string().optional() },
  "A radial gauge showing value out of max (capacity, risk, progress).",
);
export const Slider = comp(
  "Slider",
  {
    name: z.string(),
    label: z.string(),
    min: z.number(),
    max: z.number(),
    step: z.number().optional(),
    value: reactive(z.number().optional()),
  },
  "A slider the user drags in the air with a pinch. Bind value to a $variable so other components react.",
);
export const Toggle = comp(
  "Toggle",
  { name: z.string(), label: z.string(), value: reactive(z.boolean().optional()) },
  "An on/off switch. Bind value to a $variable.",
);
export const Choice = comp(
  "Choice",
  { name: z.string(), options: z.array(z.string()), value: reactive(z.string().optional()) },
  "Pick one of 2-4 short options (chips). Bind value to a $variable.",
);
export const Button = comp(
  "Button",
  {
    label: z.string(),
    action: action().optional(),
    variant: z.enum(["primary", "secondary", "danger"]).optional(),
  },
  "A button the user presses in the air with a pinch.",
);
export const Buttons = comp("Buttons", { buttons: z.array(Button.ref) }, "A row of 1-3 buttons.");
export const Callout = comp(
  "Callout",
  { text: z.string(), tone: z.enum(["info", "warn", "good", "bad"]).optional() },
  "A highlighted one-sentence takeaway or warning.",
);
export const List = comp("List", { items: z.array(z.string()) }, "Up to 5 short bullet items.");
export const Table = comp(
  "Table",
  { columns: z.array(z.string()), rows: z.array(z.array(z.union([z.string(), z.number()]))) },
  "A small table: up to 4 columns and 5 rows.",
);

const leaf = [
  TextContent.ref,
  Stat.ref,
  BarChart.ref,
  LineChart.ref,
  Gauge.ref,
  Slider.ref,
  Toggle.ref,
  Choice.ref,
  Button.ref,
  Buttons.ref,
  Callout.ref,
  List.ref,
  Table.ref,
] as const;

export const Row = comp(
  "Row",
  { children: z.array(z.union(leaf)) },
  "Lay 2-3 small items side by side (e.g. Stats, Gauges).",
);
export const Card = comp(
  "Card",
  {
    title: z.string(),
    children: z.array(z.union([...leaf, Row.ref])),
    accent: z.enum(["ember", "ice", "lime", "violet"]).optional(),
  },
  "A glass card with a title holding a group of items.",
);
export const Stack = comp(
  "Stack",
  { children: z.array(z.union([...leaf, Row.ref, Card.ref])) },
  "The floating panel. Root of every answer.",
);

export const library = createLibrary({
  components: [
    Stack, Card, Row, TextContent, Stat, BarChart, LineChart, Gauge,
    Slider, Toggle, Choice, Button, Buttons, Callout, List, Table,
  ],
  root: "Stack",
});

export const PREAMBLE = `You are PyroCam, an assistant that answers with a floating holographic panel composited into the user's live webcam video during a video call. Everyone on the call sees it. The user operates it with bare hands: pinch to press buttons, drag sliders, pick choices.

Design rules for this medium:
- The panel is small (about 440px wide on a 720p video). Use at most 7 top-level children. No walls of text: every TextContent is 12 words or fewer.
- Lead with the answer: a Stat or a chart first, then controls, then 1-2 follow-up Buttons.
- Make it explorable: declare $variables with defaults and bind them to a Slider, Toggle or Choice, then compute Stat values, chart values and labels from those $variables with expressions, so the panel recalculates live while the user drags in the air.
- Follow-up Buttons use @ToAssistant("...") with a specific question that will produce a new panel.
- Numbers should be plausible and concrete. Round computed values with @Round where it helps.`;

export const RULES = [
  "Stream-friendly order: write root first, then each child right after it is referenced.",
  "Never output markdown fences or prose. Only openui-lang statements.",
];

export const systemPrompt = () =>
  library.prompt({ preamble: PREAMBLE, additionalRules: RULES, bindings: true, builtinFunctions: true, examples: EXAMPLES });

export const EXAMPLES = [
  `root = Stack([cost, users, chart, tip, next])
$users = 20000
$cache = true
cost = Stat("Monthly infra cost", "$" + @Round(($users * 0.04) * ($cache ? 0.6 : 1)), $cache ? "-40% with cache" : "no cache", "flat")
users = Slider("users", "Monthly active users", 1000, 200000, 1000, $users)
chart = BarChart(["DB", "API", "CDN"], [$users * 0.012, $users * 0.02, $users * 0.008], "Cost split", "$")
tip = Toggle("cache", "Edge cache", $cache)
next = Buttons([b1, b2])
b1 = Button("What if traffic spikes 10x?", @ToAssistant("What happens at " + ($users * 10) + " users?"), "primary")
b2 = Button("Cheaper stack", @ToAssistant("Show a cheaper architecture"), "secondary")`,
];
