# Achievements (Feature #266): Review and First 100

This doc has two parts. Part 1 reviews the whole of `PLANNED_FEATURES.md`, checked against the code on 2026-12-15. Part 2 designs the Gamified Achievement System (#266) and lists the first 100 achievements.

Feature numbers (`#N`) are **table** row numbers in `PLANNED_FEATURES.md`, the same convention `SPRINT_PLAN.md` uses.

---

## Part 1: Review of the 300 planned features

### Shape of the backlog
| | Count |
|---|---|
| Effort | S 75 · M 75 · L 75 · XL 74 |
| Value | High 74 · Med 184 · Low 41 |
| Tier | 1: 78 · 2: 42 · 3: 87 · 4: 92 |
| Plan | Free 172 · Premium 114 · Business 13 |

The effort split is even because features 101–300 were written to bring each effort level to about 75, so the list was filled to hit counts rather than drawn from demand. Below row ~160 the features get bigger and more speculative, and most of the XL tier is a different product (marketplace, payments, enterprise, ML).

### Already shipped or partly shipped
These are in the code now but still read as "planned":

| # | Feature | Evidence |
|---|---|---|
| 40 | Multiple Images per Item | migration `017_item_photo_carousel` (`items.image_urls`) |
| 159 | List Cover Image | migration `018_list_cover_photos` |
| 163 | Profile Photo Upload | migration `016_profile_photos` |
| 137 | Mute a Specific List | migration `012_push_mutes` (`mutedListIds`) |
| 162 | Notification Preference Centre | migration `007` and `NotificationSettingsScreen` |
| 145 | Changelog in Settings | `WhatsNewService` with `releaseNotes` |
| 120, 125 | Sentence-case names, description counter | latest commit on `main` |
| 13 | Smart List Archive | Partly: manual archive and `ArchivedListsScreen` exist. The automatic archive still needs `event_date`. |
| F1 | Push infrastructure | `011_push_notifications` (`push_tokens`, `send_push`). `SPRINT_PLAN.md` still lists this as missing. |

### Duplicates and overlaps to merge
- **True duplicates:** #95 is the same as #48 (Mood Board). #96 is the same as #27 ("Gifted Before"). #142 is the same as #165 (dead links).
- **One feature in two steps:** offline #87 and #260; gift fund #88 and #276; image add #212 and #239; recommender #237 and #271; group chat #42, #190 and #213; greeting cards #171 and #225; live editing #180 and #249.
- **Overlapping mechanics:** the auctions #264 and #288. #138 "No Substitutions" repeats the existing `items.substitutions` column.
- **Numbering:** the Tier 1–3 detail headings reuse numbers. There are two sections each numbered 19, 20, 21 and 39. `SPRINT_PLAN.md` already warns about this. Renumbering the headings to match the table would end the confusion.

### Hub dependencies
A few unbuilt pieces block most of the list. Build them early, because every feature behind them waits on them.
- **`event_date` and `occasion` on lists** (#19, #20). These block about 40 features: reminders, recap, cloning, thank-you, the calendar, and most of the achievements that refer to an occasion.
- **`delivery_stage`** (#5). This blocks `giving_history` (#27), which in turn blocks streaks (#72), points (#191), history (#56), value tracking (#58) and recap (#35).
- **Thank You Tracker** (#18). Eight features build on it.
- **`list_views`** (#37). This blocks reminders to non-claimers, nudges and analytics.

### Features that conflict with the recent "remove dark patterns" work
The last few commits removed pressure tactics and tightened privacy. Several planned features pull the other way, so I'd cut or rework them:
- **Pressure on givers:** #45 tells givers the owner is saving, as a deliberate "urgency nudge". #57 and #291 add "X people viewing" and "only 2 left" pushes. #38 nudges about soft claims.
- **Keeping score between friends:** #72 shows a Generosity Score to friends, #220 is a streak leaderboard, and #284 is a "relationship ROI" dashboard.
- **Money pressure:** #265 is Buy Now Pay Later for gifts, #288 is cash bidding for the right to give, and #258 puts ads in the gift feed.
- **Location and home privacy:** #222 Gift Map and #275 smart-doorbell delivery detection.
- **Low value for the cost:** #250 blockchain certificates.

### Value labels I'd change
- **#266 Achievements is marked XL only because it waits on #191 Points and #72 Streaks.** On its own the engine is about M–L, and 45 of the 100 achievements below work on today's schema. Part 2 proposes cutting those two dependencies.
- **#193 and #194 (GDPR export, account deletion)** are legal requirements, not "valuable additions". The sprint plan says so already.

---

## Part 2: Achievement system design

### Recommendation
Build #266 as its own engine, without #191 (Points) or #72 (Streaks). Achievements only need event counts, and the app records most of those already. Ship it in waves: each wave turns on achievements as their features land. Points and streaks can later become just two more inputs.

### Rules every achievement must follow
1. **Never spoil a surprise.** Claims are hidden from list owners, so achievements must not leak them.
   - Achievements earned by claiming are **delayed**: friends see them no sooner than 14 days after the unlock, and only the month is shown, not the time.
   - Owner-side achievements about claims (#72 Wish Granted) are only checked **after the occasion date**.
   - Mutual ones (#98 Full Circle) are awarded the following January.
   - No achievement names a list, an item or a recipient.
2. **Reward thoughtfulness, not spending.** No achievement counts money spent. The price-based ones (#19, #20) reward giving givers cheaper options.
3. **No loss aversion.** No "your streak is about to break" pushes, no badges that decay, and nothing is ever taken away. Leaderboards are left out.
4. **No farming.**
   - A claim counts once it has lasted 72 hours. Claims are keyed by item, so unclaiming and reclaiming the same item counts once.
   - An item counts once it has existed for 24 hours.
   - Friend counts use accepted friendships only.
5. **Respect privacy and minors.**
   - Settings › Privacy gets two switches: "Achievements" and "Show my achievements to friends".
   - Under-13 accounts earn achievements privately, with sharing off and locked, like the analytics switch.
   - Unlock pushes go through `send_push`, so mutes and notification preferences apply.
6. **Ideas rejected for these rules:**
   - A badge for sending feedback. It would tie the account to anonymous feedback.
   - A badge for turning on notifications. That rewards granting a permission.
   - Any badge for amount spent.
   - Leaderboards on by default.

### Data model
This refines the tables described in #266:

```sql
achievements (
  id uuid pk, slug text unique, title text, description text, icon_uri text,
  category text, sort_order int,
  condition jsonb,                 -- see below
  visibility text check (visibility in ('public','delayed','private')),
  is_secret boolean default false, -- hidden in the grid until earned
  requires_feature text null,      -- e.g. '#5'; inactive until that feature ships
  active boolean default true
)
user_achievements (
  user_id uuid, achievement_id uuid, earned_at timestamptz,
  visible_from timestamptz,        -- earned_at, or +14 days for 'delayed'
  seen_at timestamptz null,        -- unlock animation plays once
  primary key (user_id, achievement_id)
)
user_stats (user_id uuid, stat text, value int, primary key (user_id, stat))
counted_events (user_id uuid, stat text, ref_id uuid, primary key (user_id, stat, ref_id))
```

**Conditions.** There are five condition types, so admins can add achievements without shipping code:
```json
{"type":"count",    "stat":"claims_kept", "gte":25}
{"type":"distinct", "stat":"claim_owner", "gte":10}
{"type":"event",    "event":"list_cover_set"}
{"type":"all",      "of":[{...},{...}]}
{"type":"meta",     "earned_gte":25}
```

**Evaluation.**
- `AFTER` triggers on `items`, `lists`, `list_members`, `claims`, `friends` and `messages` bump `user_stats`. `counted_events` stops anything counting twice.
- The triggers then call `evaluate_achievements(user_id, changed_stats)`. This runs in the same transaction, so it is cheaper and more reliable than the Database Webhook to Edge Function route in the #266 spec.
- A `pg_cron` job promotes 72-hour-old claims and 24-hour-old items, and runs the date-based checks (after the occasion, January, account anniversary).
- A few cosmetic events come from the app (theme changed, tutorial finished) through an RPC `record_event(name)` that accepts only an allow-listed set.

**App.**
- `AchievementService.ts` with a realtime subscription on the user's own `user_achievements`. A new unlock plays the Lottie once and sets `seen_at`.
- A showcase grid on `UserProfileScreen` with achievements grouped by category. Series (5, 25, 100) stack into one tile. Secret ones show as "?" until earned.
- RLS: users read all their own rows. Friends read rows where visibility is not `private` and `now() >= visible_from`.

**Effort.** The engine plus the Wave 0 catalogue is about M–L (1–2 weeks). Each later wave is about a day of SQL rows and triggers, added in the sprint that ships the feature it needs.

### Waves
| Wave | Unlocks when | Achievements |
|---|---|---|
| **W0** | Now (today's schema) | 45 |
| **W1** | Sprints 1–4 and F1 `event_date` (item fields, claim experience, sharing) | 26 |
| **W2** | Sprints 5–7 (occasions, Gift DNA, thank-yous) | 16 |
| **W3** | Sprints 8–12 (groups, backchannel, referral, budget, onboarding) | 7 |
| **Later** | Later themes (#66, #72, #73, #83, #204) | 6 |

**Shown to friends:**
- **Yes:** shown straight away.
- **Delayed:** shown 14 or more days after the unlock, with the month only.
- **Private:** only the earner sees it.

---

## The first 100 achievements

### A. Getting Started (12)
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 1 | Hello, Me | Add a display name and birthday to your profile | `profile_complete` | — | W0 | Yes |
| 2 | Say Cheese | Add a profile photo | `profile_photo` | #163 ✓ | W0 | Yes |
| 3 | Blank Canvas | Create your first list | `first_list` | — | W0 | Yes |
| 4 | First Wish | Add your first item | `first_item` | — | W0 | Yes |
| 5 | Open Door | Share a list for the first time (switch it from private to shared) | `first_share` | — | W0 | Yes |
| 6 | Come On In | Someone joins one of your lists | `first_guest` | — | W0 | Yes |
| 7 | Plus One | Join someone else's list with a share code | `first_join` | — | W0 | Yes |
| 8 | First Friend | Have your first friend request accepted, sent or received | `first_friend` | — | W0 | Yes |
| 9 | First Claim | Claim an item on someone's list and keep it for 72 hours | `first_claim` | — | W0 | Delayed |
| 10 | Hello There | Send your first message | `first_message` | — | W0 | Yes |
| 11 | Make It Yours | Change the app's appearance or theme | `appearance_changed` | — | W0 | Yes |
| 12 | Tour Guide | Finish the interactive tutorial | `tutorial_done` | #185 | W3 | Yes |

### B. List Building (14)
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 13 | Getting Organised | Have 3 active (not archived) lists at once | `lists_active_3` | — | W0 | Yes |
| 14 | List Lover | Create 10 lists over time | `lists_created_10` | — | W0 | Yes |
| 15 | Well Stocked | Have 10 or more items on one list | `list_items_10` | — | W0 | Yes |
| 16 | The Whole Registry | Have 25 or more items on one list | `list_items_25` | — | W0 | Yes |
| 17 | Cover Story | Add a cover photo to a list | `list_cover` | #159 ✓ | W0 | Yes |
| 18 | Tidy Up | Archive a list | `list_archived` | — | W0 | Yes |
| 19 | Something for Everyone | Have one list with items under $25, $25–$100 and over $100 | `price_bands_3` | — | W0 | Yes |
| 20 | Easy on the Wallet | Have 5 or more items under $25 on one list | `budget_items_5` | — | W0 | Yes |
| 21 | Crowd Pleaser | 5 people join one of your lists | `list_members_5` | — | W0 | Yes |
| 22 | Ranked and Ready | Set a priority on 5 items | `priority_5` | #1 | W1 | Yes |
| 23 | Countdown Started | Give a list an occasion date | `event_date_set` | #19 | W1 | Yes |
| 24 | Surprise Keeper | Turn on Surprise Mode for a list | `surprise_mode` | #4 | W1 | Yes |
| 25 | Mission Complete | Mark a list as fulfilled | `list_fulfilled` | #129 | W1 | Yes |
| 26 | Same Time Next Year | Clone a list for next year's occasion | `list_cloned` | #16 | W2 | Yes |

### C. Wish Quality (14)
These reward lists that are easy to buy from.
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 27 | Linked Up | Add an item with a product link | `item_link_1` | — | W0 | Yes |
| 28 | Link Library | Have 25 items with product links | `item_link_25` | — | W0 | Yes |
| 29 | Show and Tell | Add a photo to an item | `item_photo_1` | — | W0 | Yes |
| 30 | Photo Album | Give one item 3 or more photos | `item_photos_3` | #40 ✓ | W0 | Yes |
| 31 | Price Is Right | Have 10 items with a price | `item_price_10` | — | W0 | Yes |
| 32 | Paint the Picture | Have 10 items with a description of 40 or more characters | `item_desc_10` | — | W0 | Yes |
| 33 | Flexible Friend | Allow substitutions on 5 items | `substitutions_5` | — | W0 | Yes |
| 34 | Perfect Fit | Add a size or colour to 5 items | `size_color_5` | #101, #102 | W1 | Yes |
| 35 | Tagged In | Tag 10 items | `tags_10` | #8 | W1 | Yes |
| 36 | Psst, Giver | Leave a giver note on an item | `giver_note` | #3 | W1 | Yes |
| 37 | Got One Already | Mark an item "Already own" so nobody buys a duplicate | `already_own` | #9 | W1 | Yes |
| 38 | From Anywhere | Add an item from another app's share sheet | `share_sheet_add` | #24 | W1 | Yes |
| 39 | Know Me Well | Fill in every section of your Gift DNA | `gift_dna_complete` | #23 | W2 | Yes |
| 40 | Give Back | Offer a charity alternative on an item | `charity_option` | #14 | W2 | Yes |

### D. Giving (16)
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 41 | Generous | Keep 5 claims | `claims_5` | — | W0 | Delayed |
| 42 | Big Hearted | Keep 25 claims | `claims_25` | — | W0 | Delayed |
| 43 | Gift Guru | Keep 100 claims | `claims_100` | — | W0 | Delayed |
| 44 | Spread the Love | Claim from 3 different people's lists | `claim_people_3` | — | W0 | Delayed |
| 45 | Wide Circle | Claim from 10 different people's lists | `claim_people_10` | — | W0 | Delayed |
| 46 | Hidden Gem | Claim an item that has been on a list for 90 or more days | `claim_old_item` | — | W0 | Delayed |
| 47 | Top of the List | Claim an item marked Must Have | `claim_high_priority` | #1 | W1 | Delayed |
| 48 | Early Bird | Claim an item 30 or more days before the occasion | `claim_early` | #19 | W1 | Delayed |
| 49 | Thinking It Over | Make a soft claim, then firm it up | `soft_to_hard` | #2 | W1 | Delayed |
| 50 | Next in Line | Get an item through its waitlist | `waitlist_claim` | #98 | W1 | Delayed |
| 51 | Lucky Dip | Claim the item "Surprise Me" picked | `surprise_me_claim` | #97 | W1 | Delayed |
| 52 | Proxy Shopper | Claim on behalf of a friend | `proxy_claim` | #140 | W1 | Delayed |
| 53 | Did the Homework | Claim after reading the owner's Gift DNA on the confirmation screen | `dna_informed_claim` | #23, #26 | W2 | Delayed |
| 54 | Nailed It | A gift you gave gets a 5-star rating | `five_star_gift` | #168 | W2 | Private |
| 55 | Charity Champion | Donate through a "Charity Instead" option | `charity_donation` | #14 | W2 | Delayed |
| 56 | Within Budget | Finish a calendar year within your gifting budget | `year_in_budget` | #173 | W3 | Private |

### E. Follow-Through (8)
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 57 | In the Cart | Mark a claim as ordered | `first_ordered` | #5 | W1 | Delayed |
| 58 | Special Delivery | Mark a gift as delivered | `first_delivered` | #5 | W1 | Delayed |
| 59 | Reliable | Mark 10 gifts as delivered | `delivered_10` | #5 | W1 | Delayed |
| 60 | Rock Solid | Take 10 claims in a row to delivered without releasing any | `delivered_run_10` | #5 | W1 | Delayed |
| 61 | Ahead of Schedule | Mark a gift delivered 7 or more days before the occasion | `delivered_early` | #5, #19 | W1 | Delayed |
| 62 | Batch Mode | Mark 3 or more items as ordered at once | `mark_all_ordered` | #112 | W1 | Delayed |
| 63 | Receipt Ready | Verify a purchase | `purchase_verified` | #46 | W3 | Delayed |
| 64 | Tracked and Traced | Add a tracking number to a claim | `tracking_added` | #204 | Later | Delayed |

### F. Gratitude (9)
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 65 | Thank You! | Send your first thank-you from the tracker | `first_thanks` | #18 | W2 | Yes |
| 66 | Gracious | Thank every giver for one occasion | `thanked_all_1` | #18 | W2 | Yes |
| 67 | Thank-You Champion | Thank every giver for 5 occasions | `thanked_all_5` | #18 | W2 | Yes |
| 68 | Prompt and Polite | Thank every giver within 7 days of the occasion | `thanked_fast` | #18 | W2 | Yes |
| 69 | Say It With a Smile | Send a photo or video thank-you | `media_thanks` | #55 | W2 | Yes |
| 70 | Unwrapped | Post an unwrapping photo | `unwrapping_post` | #44 | W2 | Yes |
| 71 | Warm Fuzzies | Receive a thank-you for a gift you gave | `thanks_received` | #18 | W2 | Yes |
| 72 | Wish Granted | Half or more of a list's items were gifted (checked the day after the occasion, so it can't spoil it) | `wish_granted` | #19 | W1 | Yes |
| 73 | Card Sender | Send a birthday card | `birthday_card` | #171 | W2 | Yes |

### G. Friends and Community (11)
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 74 | Social Butterfly | Have 5 friends | `friends_5` | — | W0 | Yes |
| 75 | Inner Circle | Have 15 friends | `friends_15` | — | W0 | Yes |
| 76 | Chatterbox | Message 5 different friends | `message_people_5` | — | W0 | Yes |
| 77 | Birthday Wishes | Message a friend on their birthday | `birthday_message` | — | W0 | Yes |
| 78 | Full House | 10 people join one of your lists | `list_members_10` | — | W0 | Yes |
| 79 | Circle Maker | Create a friend group | `friend_group` | #28 | W3 | Yes |
| 80 | In Cahoots | Coordinate with other givers in a backchannel chat | `backchannel_msg` | #42 | W3 | Delayed |
| 81 | Cheerleader | React to 10 items on friends' lists | `reactions_10` | #156 | W2 | Yes |
| 82 | Welcome Aboard | A friend joins the app with your referral code | `referral_converted` | #202 | W3 | Yes |
| 83 | Small World | Add a friend from "People you may know" | `suggested_friend` | #161 | W3 | Yes |
| 84 | On a Roll | Give a gift for 3 friend occasions in a row | `streak_3` | #72 | Later | Delayed |

### H. Occasions and Seasons (8)
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 85 | Festive Spirit | Keep a claim made in December | `december_claim` | — | W0 | Delayed |
| 86 | Four Seasons | Keep claims made in all four quarters of one year | `four_quarters` | — | W0 | Delayed |
| 87 | Birthday Hero | Mark a gift delivered for a birthday occasion | `birthday_delivered` | #5, #20 | W1 | Delayed |
| 88 | Wedding Bells | Give a gift from a wedding list | `wedding_gift` | #20 | W1 | Delayed |
| 89 | Baby Steps | Give a gift from a baby-shower list | `baby_gift` | #20 | W1 | Delayed |
| 90 | Planner | Have occasion dates on 3 upcoming lists | `planned_3` | #19 | W1 | Yes |
| 91 | Pencilled In | Add an occasion to your phone's calendar | `calendar_added` | #34 | W2 | Yes |
| 92 | One Year In | Reach your account's first anniversary, with at least one list or claim | `anniversary_1` | — | W0 | Yes |

### I. Group Gifting and Exchanges (4)
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 93 | Secret Santa | Take part in a gift exchange | `exchange_joined` | #66 | Later | Yes |
| 94 | Head Elf | Organise a gift exchange of 4 or more people | `exchange_organised` | #66 | Later | Yes |
| 95 | Chip In | Contribute to a group gift | `group_gift_pledge` | #73 | Later | Delayed |
| 96 | Fully Funded | Coordinate a group gift to full funding | `group_gift_funded` | #83 | Later | Delayed |

### J. Secret and Meta (4)
| # | Achievement | How to earn | Slug | Needs | Wave | Shown to friends |
|---|---|---|---|---|---|---|
| 97 | Twinning *(secret)* | You and a friend add the same product link to your own lists | `twinning` | — | W0 | Yes |
| 98 | Full Circle *(secret)* | You and a friend each claim from the other's list in the same year (awarded the next January) | `full_circle` | — | W0 | Private |
| 99 | Collector | Earn 25 achievements | `meta_25` | — | W0 | Yes |
| 100 | Completionist | Earn every achievement in one category | `meta_category` | — | W0 | Yes |

---

## Suggested next steps
1. Decide whether to drop the #191 and #72 dependencies from #266 as proposed. If yes, update the #266 entry and move "Games and gamification" in `SPRINT_PLAN.md` from "revisit last" to after Sprint 4. The Wave 0 slice needs nothing else.
2. Sign off on the six rules above, especially the delayed visibility for anything earned by claiming. They decide the RLS and the cron jobs.
3. Give icon briefs to design. There are 10 category colours, and each series (5, 25, 100) shares one icon with a numeral.
