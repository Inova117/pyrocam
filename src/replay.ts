// Scripted answers: the demo works with no API key, and rehearsals are repeatable.
// Live model answers replace these when a provider is configured (see server.mjs).

export const WALL_PROMPT = `You are an old-fashioned text chatbot. Answer in ONE long, dense paragraph of plain prose, 200 to 260 words. No headings, no lists, no markdown, no line breaks, no numbers formatted as tables. Start with "Great question!" and hedge a lot.`;

export interface Preset {
  key: string;
  question: string;
  wall: string;
  ui: string;
}

export const PRESETS: Preset[] = [
  {
    key: "1",
    question: "We have 50k users. Should we use RAG or long context?",
    wall: `Great question! Choosing between retrieval-augmented generation and long-context approaches depends on a wide variety of factors that are worth considering carefully, including but not limited to your document corpus size, query patterns, latency requirements, accuracy expectations, team expertise, infrastructure maturity and of course budget constraints, which can vary significantly from organization to organization. Generally speaking, retrieval-augmented generation can be more cost-effective at scale because it only passes the most relevant chunks of information to the model, although this does introduce additional complexity in terms of embedding pipelines, vector databases, chunking strategies and retrieval quality evaluation, all of which require ongoing maintenance. On the other hand, long-context models allow you to simply include large amounts of text directly in the prompt, which can simplify the architecture considerably and may improve reasoning across documents, but the cost per query tends to scale with the number of tokens processed, which at fifty thousand users could become substantial depending on usage frequency. It is also important to consider latency, since longer prompts typically take longer to process. Many teams find that a hybrid approach works well, using retrieval to narrow down candidates and longer context windows for synthesis. Ultimately, the best choice depends on your specific requirements, so I would recommend running experiments with representative workloads, measuring cost, latency and answer quality, and iterating from there. Let me know if you would like me to elaborate on any of these considerations in more detail!`,
    ui: `root = Stack([verdict, kpis, users, mode, chart, note, next])
$users = 50000
$mode = "RAG"
verdict = Callout($mode == "RAG" ? "RAG wins at this scale: 9x cheaper per query" : "Long context is simpler, but every token is billed", $mode == "RAG" ? "good" : "warn")
kpis = Row([cost, lat])
cost = Stat("Monthly LLM cost", "$" + @Round($users * 6 * ($mode == "RAG" ? 0.004 : 0.036)), $mode == "RAG" ? "-89% vs long ctx" : "baseline", $mode == "RAG" ? "down" : "up")
lat = Stat("p50 latency", ($mode == "RAG" ? "1.4" : "4.8") + "s", $mode == "RAG" ? "snappy" : "slow", $mode == "RAG" ? "down" : "up")
users = Slider("users", "Monthly active users", 5000, 500000, 5000, $users)
mode = Choice("mode", ["RAG", "Long context"], $mode)
chart = BarChart(["Embed", "Retrieve", "Generate", "Context"], $mode == "RAG" ? [$users * 0.002, $users * 0.001, $users * 0.021, 0] : [0, 0, $users * 0.021, $users * 0.195], "Monthly cost by stage", "$")
note = TextContent("Assumes 6 questions per user per month.", "small")
next = Buttons([b1, b2])
b1 = Button("Show the architecture", @ToAssistant("Show the RAG architecture for " + $users + " users"), "primary")
b2 = Button("When does long context win?", @ToAssistant("When does long context beat RAG?"), "secondary")`,
  },
  {
    key: "2",
    question: "Plan a 3-day trip to Mexico City for two, under $1,500",
    wall: `Great question! Mexico City is a wonderful destination with an incredible variety of experiences to offer, and planning a trip there for two people on a budget of around fifteen hundred dollars is certainly possible depending on several factors such as the time of year you travel, where you are flying from, the type of accommodation you prefer and how you like to spend your days. Generally speaking, flights can represent a significant portion of the budget, so it may be worth comparing prices across different airlines and dates. For accommodation, neighborhoods like Roma Norte and Condesa are popular with visitors thanks to their tree-lined streets, cafes and nightlife, although Centro Histórico can be more affordable and is close to many major landmarks such as the Zócalo and the Metropolitan Cathedral. On your first day you might consider exploring the historic center and enjoying street food, while a second day could include a visit to the ancient city of Teotihuacán, which is about an hour away and famous for its pyramids, ideally arriving early to avoid crowds and heat. A third day could be spent in Coyoacán, visiting the Frida Kahlo Museum and the colorful markets. Food in Mexico City can be very affordable if you eat at local taquerías and markets, though fine dining options are also available. Remember to consider travel insurance, local transportation such as the metro or ride-sharing apps, and tipping customs. I hope this helps you start planning, and let me know if you need more details!`,
    ui: `root = Stack([total, budget, nights, hotel, split, plan, next])
$nights = 3
$hotel = "Boutique"
rate = $hotel == "Hostel" ? 55 : $hotel == "Boutique" ? 140 : 330
spend = 520 + $nights * rate + $nights * 2 * 85
total = Stat("Trip total for two", "$" + @Round(spend), spend > 1500 ? "over budget" : "$" + @Round(1500 - spend) + " to spare", spend > 1500 ? "up" : "down")
budget = Gauge("Budget used", @Round(spend), 1500, "$")
nights = Slider("nights", "Nights", 2, 7, 1, $nights)
hotel = Choice("hotel", ["Hostel", "Boutique", "Luxury"], $hotel)
split = BarChart(["Flights", "Hotel", "Food", "Fun"], [520, $nights * rate, $nights * 2 * 55, $nights * 2 * 30], "Where the money goes", "$")
plan = List(["Day 1: Roma Norte tacos and Chapultepec", "Day 2: Teotihuacán pyramids at sunrise", "Day 3: Coyoacán and the Frida Kahlo Museum"])
next = Buttons([b1, b2])
b1 = Button("Book the cheapest flights", @ToAssistant("Find the cheapest flights for " + $nights + " nights"), "primary")
b2 = Button("Make it a food trip", @ToAssistant("Rebuild this as a food-focused trip"), "secondary")`,
  },
  {
    key: "3",
    question: "What happens to our cloud bill if traffic triples?",
    wall: `Great question! Predicting how your cloud bill will change if traffic triples depends on many different variables, including your current architecture, the pricing model of your cloud provider, how your services scale, whether you are using reserved or on-demand instances, the efficiency of your caching layer, your database configuration and the nature of the traffic itself, since read-heavy and write-heavy workloads can behave very differently. In general, compute costs often scale roughly linearly with traffic if you rely on autoscaling, although there can be economies of scale in some areas and unexpected step changes in others, for example when you exceed the limits of a particular instance size or database tier and need to upgrade to a larger and more expensive option. Data transfer and egress charges can also grow faster than expected, particularly if you serve large assets without a content delivery network. Databases are frequently the first bottleneck, as connection limits, storage input and output and replication can all require attention when load increases significantly. To manage costs you might consider reserved instances or savings plans, which can offer substantial discounts in exchange for a commitment, as well as optimizing queries, adding caching and reviewing idle resources. It would be a good idea to run load tests and use your provider's pricing calculator to estimate more precisely. I hope this gives you a helpful overview, and feel free to ask if you would like more specific guidance!`,
    ui: `root = Stack([bill, growth, trend, opts, db, warn, next])
$mult = 3
$reserved = false
factor = $reserved ? 0.62 : 1
bill = Stat("Monthly cloud bill", "$" + @Round(18400 * $mult * factor), "+" + @Round(($mult * factor - 1) * 100) + "% vs today", "up")
growth = Slider("mult", "Traffic multiplier", 1, 10, 0.5, $mult)
trend = LineChart(["Jan", "Feb", "Mar", "Apr", "May", "Jun"], [18400, 18400 * (1 + ($mult - 1) * 0.2) * factor, 18400 * (1 + ($mult - 1) * 0.4) * factor, 18400 * (1 + ($mult - 1) * 0.6) * factor, 18400 * (1 + ($mult - 1) * 0.8) * factor, 18400 * $mult * factor], "Projected bill", "$")
opts = Toggle("reserved", "Reserved instances (1 year)", $reserved)
db = Gauge("Postgres connections", @Min([100, 34 * $mult]), 100, "%")
warn = Callout($mult > 2.5 ? "Postgres runs out of connections first: add a pooler" : "Plenty of headroom at this traffic", $mult > 2.5 ? "bad" : "good")
next = Buttons([b1, b2])
b1 = Button("Fix the database first", @ToAssistant("How do we scale Postgres for " + $mult + "x traffic?"), "primary")
b2 = Button("Cut 30% of the bill", @ToAssistant("Where can we cut 30% of the cloud bill?"), "secondary")`,
  },
];

const q = (s: string) => JSON.stringify(s.replace(/\s+/g, " ").slice(0, 60));

function followUp(question: string): string {
  return `root = Stack([head, steps, effort, impact, next])
$weeks = 2
head = Callout(${q(question)}, "info")
steps = Card("Plan", [list], "ice")
list = List(["Measure the baseline this week", "Ship the smallest change behind a flag", "Compare cost and latency, then roll out"])
effort = Slider("weeks", "Weeks of effort", 1, 8, 1, $weeks)
impact = Row([s1, s2])
s1 = Stat("Expected savings", @Round(8 + $weeks * 4) + "%", "estimate", "down")
s2 = Stat("Risk", $weeks > 4 ? "Medium" : "Low", $weeks + " weeks", "flat")
next = Buttons([b1])
b1 = Button("Start over", @ToAssistant("Start over with a new question"), "secondary")`;
}

const GENERIC_WALL = `Great question! There are many different factors to consider here, and the right answer really depends on your specific situation, goals, constraints and context, which can vary quite a lot from case to case. Generally speaking, it is a good idea to start by clarifying what you are trying to achieve and what success looks like, then gather relevant information and compare a few options against criteria such as cost, time, risk and long-term maintainability. Some people prefer to start small and iterate, while others prefer to plan more thoroughly up front, and both approaches have advantages and disadvantages depending on the circumstances. It can also be helpful to consult people who have faced similar decisions, review case studies and consider potential second-order effects that may not be obvious at first. Keep in mind that trade-offs are almost always involved, and that what works well for one team or person may not work as well for another. In many cases a hybrid approach that combines elements of several options can offer a reasonable balance. Ultimately, I would recommend experimenting, measuring results and adjusting your plan as you learn more. I hope this overview is helpful, and please let me know if you would like me to go into more detail on any particular aspect!`;

type Msg = { role: string; content: string };

export function replayFor(mode: "ui" | "wall", messages: Msg[]): string {
  const userTurns = messages.filter((m) => m.role === "user");
  const first = userTurns[0]?.content ?? "";
  const last = userTurns[userTurns.length - 1]?.content ?? "";
  const preset = PRESETS.find((p) => p.question === (mode === "wall" ? last : first));
  if (mode === "wall") return preset?.wall ?? GENERIC_WALL;
  if (userTurns.length === 1 && preset) return preset.ui;
  return followUp(last.split("\n")[0]);
}
