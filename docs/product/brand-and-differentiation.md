# Brand position and differentiation

*Last updated 2026-09-29.*

## The position

> **Outpost is the community centre, not the nightclub.**

Most competitors are dark, party-focused or trying to look hip (Posh, Partiful, 222). Outpost is the **warm, daylight, everyone-welcome** option. The aim is broad adoption: the 45-year-old hockey dad, the new-to-Canada nurse, the retired couple taking up pickleball and the 24-year-old looking for a climbing crew should all feel it's for them.

The brand already points this way: a signpost logo and the line "Post up. Go out." Keep both. (The first peach and ember colours were replaced on 2026-12-11 by the Corkboard look, a community noticeboard in cork, paper and marker green; see [ADR 0028](../adr/0028-corkboard-visual-direction.md). On 2026-12-22 that look was replaced in turn by a plain one, sand and paper with the same marker green and one type family; see [ADR 0062](../adr/0062-your-week-and-plain-look.md).) Change the parts of the demo and landing page that lean toward nightlife (dark hero sections, "night out energy").

## Design principles

| Principle | In practice |
|---|---|
| **Daylight by default** | Light mode is the default, with warm canvas (`#FFF8F4`) backgrounds. Dark mode is available but never the brand's face. Landing hero sections use light backgrounds. |
| **Real people, real places** | Photography and illustration show everyday activity (rinks, trails, kitchens, community halls), not clubs and neon. |
| **Plain, warm language** | "You're in!" not "Secure your spot." "6 of 8 are in, it happens if 2 more join" not "75% capacity." No slang that dates the brand. |
| **Beginner friendly is first-class** | Every event can say "Beginner friendly", "Newcomers welcome" or "Come solo, lots do". It's a filter too. |
| **Accessible to everyone** | WCAG 2.2 AA; large tap targets; screen-reader labels; the escrow-bar colours pass contrast checks. |
| **Clear about money** | The all-in price is shown everywhere (also a legal requirement in Canada, see [payments.md](../architecture/payments.md)). "You won't be charged unless it happens" appears on every paid event. |
| **Safe, not scary** | Safety features exist and are visible (verified badge, public venues, report) but the copy isn't fear-based. |

## Differentiators beyond features

1. **"Come solo" is normal.** Events can show "3 people are coming solo". An optional **"first-timer buddy"** pairs a newcomer with a regular. This targets the biggest fear new people have.
2. **Inclusion tags:**
   - Beginner friendly
   - Newcomers welcome
   - Sober-friendly / alcohol-free
   - Family / kid-friendly
   - Wheelchair-accessible venue
   - Low-sensory / quiet
   - Cultural, faith, language and identity communities (Nigerian, Muslim, Punjabi-speaking, LGBTQ+, women, ...). These are a core way to find your community; see [identity-communities.md](identity-communities.md).
   - Language spoken (Punjabi, Tagalog, Arabic, Mandarin, Spanish, French; Calgary's large language communities)

   By default these are **"focused on" tags, not access restrictions**. "Only for" eligibility (e.g. a Muslim women's event) is designed, but launches only after legal review ([identity-communities.md](identity-communities.md)).
3. **Multilingual from the start:** UI localization is planned in the codebase from day one (i18n keys, no hard-coded strings) even if only English ships first.
4. **Neighbourhood-level community:** partner with Calgary **community associations** as hosts. They already run events and would gain a modern tool with free events and payments.
5. **Fair to hosts:**
   - Hosts are never out of pocket (money is committed before the host books).
   - Hosts get paid fast.
   - Free events are free forever.

   Meetup's organizer fees are the biggest complaint in the category.
6. **Guaranteed, not hoped for:** the "it happens or nobody pays" promise is the product's emotional core. It's the one thing a group chat can't do.
7. **No feed doom-scroll:** the social layer shows **plans**, not posts, likes or follower counts. There are no public follower counts at all. This keeps it friendly and hard to game.

## Tone examples

| Instead of | Say |
|---|---|
| "Secure your spot now!" | "Count me in" |
| "Event cancelled due to insufficient participation" | "Not enough people this time, so nobody was charged. Want to try another date?" |
| "Verification required" | "This host asked for verified profiles. It takes about 2 minutes." |
| "Join the hottest events in YYC" | "Find something to do this weekend" |

## Rules for any marketing or demo asset

- Light hero sections, not dark.
- No testimonials, waitlist counts or "zero no-shows" style claims that are not real ("never fake a state").
- "Made in Calgary", not "Built in Canada".
- Examples lean to sports, outdoors and community events, not nightlife.
- Show the all-in price at checkout, with no separate fee line.
- Keep the minimum and confirm thresholds consistent.
- The logo direction is Concept C. The "Night" direction is retired.
