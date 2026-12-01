import { describe, expect, it } from "vitest";
import { rowText } from "@attache/contracts";

// What a row's middle and trailing columns say, from the titles the connectors write today.

const item = (kind: string, sourceKind: string, title: string, extra: { summary?: string; url?: string | null } = {}) => ({
  kind,
  sourceKind,
  title,
  summary: extra.summary ?? "",
  url: extra.url ?? null,
});

describe("a row's subject and source line", () => {
  const cases: Array<[name: string, row: ReturnType<typeof item>, subject: string, source: string]> = [
    [
      "a review request moves the repository to the source line",
      item("review_request", "github", "Review acme/web#42: Add checkout retry", { url: "https://github.com/acme/web/pull/42" }),
      "Add checkout retry",
      "GitHub · acme/web #42",
    ],
    [
      "an authored PR names its repository",
      item("authored_pr", "github", "Address the pagination feedback", { url: "https://github.com/acme/api/pull/391" }),
      "Address the pagination feedback",
      "GitHub · acme/api #391",
    ],
    ["an assigned issue names its repository", item("assigned_issue", "github", "Flaky login test", { url: "https://github.com/acme/api/issues/7" }), "Flaky login test", "GitHub · acme/api #7"],
    ["a Gmail reply moves the sender to the source line", item("pending_reply", "gmail", "Reply to Nora Lind: Confirm the pilot window"), "Confirm the pilot window", "Gmail · Nora Lind"],
    ["a Followed email names its sender on the source line", item("signal_match", "gmail", "Invitation: Design review", { summary: "From Google Calendar" }), "Invitation: Design review", "Gmail · Google Calendar"],
    ["a Followed Slack message names its channel on the source line", item("signal_match", "slack", "Release 4.2 is out", { summary: "From #bolia-releases" }), "Release 4.2 is out", "Slack · #bolia-releases"],
    ["a Followed item from nowhere named shows only its source", item("signal_match", "confluence", "Pilot plan"), "Pilot plan", "Confluence"],
    ["a Gmail reply without a subject keeps its title", item("pending_reply", "gmail", "Reply to Nora Lind: (no subject)"), "Reply to Nora Lind: (no subject)", "Gmail"],
    ["a Slack DM shows the message, with the sender on the source line", item("pending_reply", "slack", "Reply to Mira in Slack", { summary: "Can you look at the checkout PR today?" }), "Can you look at the checkout PR today?", "Slack · Mira"],
    ["a Slack mention shows the message, with the channel on the source line", item("mention", "slack", "Mentioned in #general", { summary: "<@U0SELF|Alex> can you confirm the release date?" }), "@Alex can you confirm the release date?", "Slack · #general"],
    ["Slack's markup reads as words", item("mention", "slack", "Mentioned in Slack", { summary: "<@U0SELF> see <#C01|ops> and <https://x.example/p|the plan>\nsecond line" }), "@someone see #ops and the plan", "Slack"],
    ["Slack's special mentions and escapes read as written", item("mention", "slack", "Mentioned in #ops", { summary: "<!here> <!subteam^S1|@oncall> Check R&amp;D &lt;prod&gt; <!channel>" }), "@here @oncall Check R&D <prod> @channel", "Slack · #ops"],
    ["a Slack date reads as its fallback text", item("mention", "slack", "Mentioned in #ops", { summary: "Review by <!date^1392734382^{date}|2014-02-18>" }), "Review by 2014-02-18", "Slack · #ops"],
    ["a Slack message without text keeps its title", item("pending_reply", "slack", "Reply to Mira in Slack", { summary: "" }), "Reply to Mira in Slack", "Slack · Mira"],
    [
      "a Confluence mention moves who mentioned to the source line",
      item("mention", "confluence", 'Mentioned in "Pilot plan"', { summary: "Ana Ruiz mentioned you in Payments." }),
      "Pilot plan",
      "Confluence · Ana Ruiz",
    ],
    ["a Jira item moves its key to the source line", item("overdue_work_item", "jira", "PAY-119 overdue since 2026-11-10: Submit the pilot decision"), "Submit the pilot decision", "Jira · PAY-119"],
    ["a Jira item due soon too", item("due_work_item", "jira", "PAY-114 due 2026-11-20: Verify receipt timestamps"), "Verify receipt timestamps", "Jira · PAY-114"],
    [
      "a deadline names its note",
      item("deadline", "vault", "Due in 3 days: Send the board pack", { summary: "From “Board” (projects/board.md, line 4), due 2026-11-21." }),
      "Send the board pack",
      "Notes · Board",
    ],
    ["an overdue deadline", item("deadline", "vault", "Overdue: File the expenses", { summary: "From “Admin” (admin.md, line 2), due 2026-11-01." }), "File the expenses", "Notes · Admin"],
    ["an invite response", item("invite_response", "gcal", "Respond to invite: Offsite planning"), "Offsite planning", "Google Calendar"],
    ["meeting prep", item("meeting_prep", "gcal", "Prepare for Design review"), "Design review", "Google Calendar"],
    [
      "a fact to check keeps its title and comes from the Brain",
      item("fact-review", "vault", "Review date passed: “Status” in Orion migration"),
      "Review date passed: “Status” in Orion migration",
      "Brain",
    ],
    ["a Replication item", item("replication_blocked", "replication", "Replication is blocked"), "Replication is blocked", "Replication"],
    ["an unknown kind and source keep what they have", item("calendar_event", "new_source", "Something new"), "Something new", "New source"],
    ["a kind named like an object property is unknown, not a rule", item("constructor", "toString", "Odd one"), "Odd one", "ToString"],
    ["a title that only looks like a prefix is kept", item("deadline", "vault", "Overdue:", { summary: "" }), "Overdue:", "Notes"],
  ];
  it.each(cases)("%s", (_name, row, subject, source) => {
    expect(rowText(row)).toEqual({ subject, source });
  });
});
