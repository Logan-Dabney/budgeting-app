# Features

Everything the app does, screen by screen. Want to see it first? Run the
[demo](../README.md#try-it-in-one-minute).

- **Setup steps**: a new install starts with a card at the top of Budget that leads through your
  Plaid keys, your accounts and your first budgets, and ticks off each one. Hide it whenever you
  like; Settings > Setup steps opens it again.
- **Accounts**: the Accounts tab shows your balances and net worth. In Settings > Accounts,
  link banks and cards (transactions and balances) and brokerages like Robinhood (holdings
  and balances). New transactions sync every 6 hours, or tap Sync on the Accounts tab.
  Anything you can't link (cash, a car or home, crypto, a personal loan) you can add yourself
  under "Added by hand" in Settings > Accounts and update the balance when it changes. These
  count toward net worth, and loans or cards you add go into the debt planner. Tap any card
  or loan to enter its interest rate and minimum payment.
- **SimpleFIN** (Settings > Accounts > Link with SimpleFIN): banks Plaid can't reach, all linked with
  one setup token from [SimpleFIN's site](simplefin.md). Tap an account to say what it is, since
  SimpleFIN doesn't.
- **Import from a file** (Settings > Accounts > Import transactions from a file): bring in a bank's CSV,
  OFX or QFX file, into an account you added yourself ("Bank account (not linked)" or a credit
  card) or into a linked one for the history before its link starts. For CSV, pick which
  column holds the date, description and amount once; it's remembered for that account. The
  app shows how many rows are new and how many are already there before anything is added, and
  skips rows it already has, so overlapping files are fine. Your auto-rules sort what comes in.
  Importing doesn't change an account's balance.
- **Categories**: each transaction gets a budget category from Plaid's own
  categories. Your rules win over Plaid ("anything from King Soopers is Groceries"),
  and a category you pick by hand always wins. Picking one with
  "Always put it here" creates the rule for you.
- **Auto-rules** (Settings): see every rule and how many transactions it sorts, edit or delete
  it, or add one by hand with a live preview of what it would catch. Rules apply to new
  transactions as they sync and to past ones (except ones you picked by hand). When you move the
  same merchant to the same category by hand twice, the app suggests a rule for it.
- **Budget**: a monthly budget per category with how much is spent and left. Turn on "Roll over
  unspent money" in a category's sheet and what it doesn't spend carries into next month's budget,
  while going over comes out of it ("+$42 from October"). It starts the month you turn it on.
- **Month end**: works out income minus spending (leaving out what rollover categories keep) and suggests, in order:
  1. raising next month's budget for categories you overspent three months in a row,
  2. building your emergency fund (3 months of spending by default),
  3. the extra mortgage payments your mortgage payoff plan calls for that month, then paying extra on your debt with an interest rate of 5% or more, aimed at the debt your payoff plan targets first,
  4. staying on pace for goals with a date,
  5. splitting the rest between investing and savings.
     You can edit or untick any line, then tap "Use this plan" once the month is over. Goals get credited and
     raised budgets apply next month. **It never moves money.** You do that in your bank or Robinhood.
- **Insights**:
  - _This week_: what you spent (bills listed separately), compared with a typical week, plus anything unusual.
  - _Cash until payday_: your checking balance projected to the next paycheck, from upcoming bills, your usual
    card payments and your usual daily spending. Until every card has a regular monthly payment, what you spend on
    cards counts as you spend it.
  - _Bills and subscriptions_: found automatically from charges that repeat on a schedule, with the next date and a flag when a price goes up.
  - _Bills_ (calendar): every bill, card payment and paycheck on a month calendar, paid ones greyed out, with your
    checking balance projected for each day ahead (up to 3 months out). Days where it would drop under
    your low-balance amount ($100 by default, in Settings) are tinted red, and you get a notification
    about two weeks ahead saying which bill causes it and how much to move into checking.
  - _Bills_ › _By paycheck_: what each paycheck covers before the next one, for now and the next two. From what's in
    checking (or the paycheck) it takes the bills up to and including the next payday, everyday spending, the
    low-balance amount from Settings, money you've already set aside, and this month's sinking-fund amounts. When a
    later paycheck can't cover its bills, the earlier one keeps the difference. The rest is "Left to use". It says how
    much checking would be short and by when, and it doesn't count a late paycheck until it's in. It asks once whether
    your sinking-fund money is in checking or in savings. It only estimates: it moves no money, and month end still
    decides about what's left. A rollover budget's money spent on a card counts as spent right away, not when you
    pay the card.
  - _Savings goals_: progress, and how much a month each needs to hit its date. Month end feeds them.
  - _Net worth_: bank, brokerage and card balances over time (one point per day). When accounts were added in the
    period shown, it names them, since their balances aren't money you made.
  - _Trends_: spending by category month over month, with callouts like "92% more on Dining Out
    than in October", and this month so far vs the same point last month. Tap a category's
    bar to see that month's transactions.
  - _Debt_: a payoff plan for your cards and loans. Avalanche (highest interest first, least
    interest overall) or snowball (smallest balance first). Set an extra amount per month and see
    your debt-free date, total interest, the payoff order, and how it compares with paying only minimums.
    Your home shows here too: its value, what you owe on it, and your equity.
  - _Mortgage payoff planner_ (Debt tab, under your mortgage): your payoff date and interest left on
    schedule, and what extra payments change: an amount every month, one a year (pick the month), and
    one-time lump sums. Numbers update as you type; "Save my plan" makes month end suggest each extra
    payment when it comes due. Escrow is left out, so only principal and interest count. It also shows
    what half your usual month-end leftover would do if it went to the mortgage too.
  - _Home value_: add your home under Settings > Accounts (Add > Home or property) with its address. With a free
    [RentCast](https://app.rentcast.io/app/api) API key in Settings > Keys and services, the server gets a new value
    estimate about once a month (1 of the free plan's 50 requests) and counts it in net worth. Zillow and
    Redfin have no public API, so RentCast is the source. Without a key, or with automatic updates off,
    you type the value in (from an appraisal, say). Only the address is sent to RentCast.
    The server never makes more than 2 RentCast requests a calendar month (failed ones count too), so
    you stay inside the free plan. "Most lookups a month" there changes it (at most 50). Once the month's
    lookups are used up, the home keeps its last value until the 1st; account syncing isn't affected.
    If the estimate looks off, add the home's bedrooms, bathrooms and square feet: they're sent with each
    lookup in place of RentCast's public records, and the Debt tab shows what RentCast based its estimate on.
  - _Taxes_: a year-round tracker for tax time (not tax advice). It spots donations, medical and
    dental bills, HSA contributions, property tax and state, local and federal tax payments in your
    transactions (pharmacy runs and vet bills are left out). Change or add a tag from any transaction
    in Activity. Mortgage interest comes from your lender through Plaid, or is estimated from each
    payment for a mortgage you added; type in the number from your 1098 to replace it. From taxable
    brokerage accounts (IRAs, 401(k)s and HSAs are left out) it adds up dividends, interest and an
    estimate of gains on what you sold (oldest shares first, long vs short term). It compares
    itemizing with the standard deduction for your filing status (2025 and 2026 IRS amounts), and
    "Export CSV" makes a file for your tax preparer.
  - _Ask_: questions in plain English ("how much did I spend at Amazon this year?"). Claude looks up
    the answer in your data with read-only tools. Needs an Anthropic API key
    (from console.anthropic.com) in Settings > Keys and services; without it the tab says how to turn it on. Your question and the
    data Claude looks up are sent to Anthropic's API to answer it, and each question costs a little API usage.
- **Receipt photos**: open a transaction in Activity and tap "Take photo" or "Choose photo". The
  phone shrinks each photo (about 200-500 KB) before uploading it. Photos are kept in the database,
  so they're in the Docker volume and in every backup, and the server only shows them to the
  unlocked app. A 📎 in Activity marks transactions that have one. When a pending charge posts,
  its photos move to the posted transaction. Deleting a photo has Undo: the server keeps a
  deleted photo out of sight for 10 minutes before removing it for good, so a backup taken in
  those minutes still holds it.
- **Notes, names and hide**: open a transaction in Activity and tap ⋯ to give it your own name
  (the bank's stays underneath in small text), add a note (📝 in the list), or hide it so it
  counts nowhere: for duplicates and charges refunded in full. Activity's search covers names and
  notes, and ⋯ › Show hidden brings hidden ones back. They follow a pending charge
  when it posts, and so do a category and tax tag you picked.
- **Alerts and notifications**: when a category passes 90% of its budget, a charge over $200 posts,
  a bill goes up, or a paycheck is in (with what's left to use until the next one), plus a summary every Sunday at 6 PM. They appear under the bell, and as phone
  notifications once you turn them on in Settings. On iPhone this needs iOS 16.4+ and the app added
  to your Home Screen.

- **Check the app's categories**: when the app picks a category by itself, Activity shows a "3 to check" card
  with this month's and last month's. Tap ✓ if it's right or tap the row to change it, or say all of them look
  right; each has Undo. One it couldn't place needs a category first. What you or your rules sorted isn't asked about, so rules make the list shorter. Month
  end says how many of its month are left.
- **Change several at once**: in Activity, tap ⋯ > Select several, pick the transactions (search
  first to find one shop's in every month) and set their category, sinking fund or tax tag, or hide
  them, in one Save with Undo. Split charges, and ones someone owes you for, keep their category
  and fund.
- **Sinking funds** (on the Budget screen, also in Activity and Month end): set money aside for costs that
  don't come every month, like car registration, insurance every six months or Christmas. Group funds
  (Car > Registration, Maintenance), give each a target and due date or a set amount a month, and pay
  transactions from a fund by hand or with a rule. Month end suggests what to put in each, and the bill
  calendar shows when they come due.
- **Split transactions**: split one charge across several categories (a Target run that's half
  groceries, half household), from the transaction in Activity.
- **Money you're owed back**: tap "Someone owes me for this" in a transaction and say who owes you how much. Your
  budget, trends, reports, taxes and Ask then count only your share, and an "Owed to you" card on Budget shows who
  still owes you and for how long. When money comes in with the same amount or their name, that card and the payment's
  own sheet ask "Is this Sam's $90?". One tap links it, and nothing is linked without your tap. You can also link a
  payment by hand, part of one, or one payment to several charges, or say it was paid in cash. "Stop expecting it"
  makes the rest your spending again. The Sunday summary lists what has been open for more than two weeks. Month end
  counts the whole charge in its month and the payment once it's in your account, so it never suggests using money
  that isn't back yet. Ask knows who owes you too: the names you typed go to Anthropic with the data it looks up.
- **Retirement** (Insights > Retire): when you could stop working, from what you have and what you
  save today, and how saving more or retiring later changes it.
- **Monthly report**: on the 1st, a notification with what came in, what went out, what was left over and how
  net worth moved, linking to a full report for the month.
- **Year in review**: early in January, a notification opens a look back at the year: what came in, what you
  spent and what was left over, each month's spending, what changed from the year before, your biggest
  purchases, top places, and how net worth moved. Any year is a tap away from Insights > Trends or December's
  report; the current one counts the months that are over. What sinking funds paid counts as spending here,
  so the year isn't the twelve monthly reports added up. If a bank's history starts partway, it says which
  months it compares.
- **Face ID**: unlock with Face ID (a passkey) instead of staying signed in on the phone. See
  Settings > Face ID.
- **People** (Settings > People): give someone else a sign-in of their own, with their own name, passcode and
  Face ID, to the same accounts and budget. You stay the owner: only you can reach keys, backups, recent
  problems and people, link SimpleFIN, or delete an account everyone sees with its history. Everyone else can do the
  rest, including linking a bank through Plaid, Ask and Export. A bank is unlinked by whoever linked it. If they forget their passcode or lose
  their phone, you can set a new one: it signs them out everywhere, turns off their Face ID and notifications, and
  tells them. Alerts are shared, so reading them marks them read for everyone, changes don't say who made them, and when two people edit the same thing the last save
  wins. Off in demo mode.
- **Mine, yours and ours**: once two people use the app, tap an account in Settings > Accounts to say whose it is.
  Accounts and Activity then have a filter: All, Ours, Mine, Sam's. It is only a label: everyone sees the account, and
  it counts the same in the budget and net worth. When someone is removed, theirs become ours.
- **Private accounts**: whoever added an account can pick "Only me" under "Who sees it?" in its sheet, and with two people
  the app asks before it links a bank. Then only you see the account and its transactions, and it is out of the budget,
  Month end, Insights, bills, forecast, taxes, alerts, Ask and net worth for both of you, so you both see the same numbers.
  - An account you already had is private from that day. The other person still sees its earlier transactions, so past
    months don't change. An older one that only comes in later, from the bank or a file, is private. Net worth drops by
    its balance that day, and the charts say why. The other person gets an alert that you made an account private. It
    doesn't name it, but they will notice that it is gone from Accounts.
  - You still see it in Accounts and Activity, marked "Only you", and in your own export. Your auto-rules sort its
    transactions, but one of them can't make a rule, because everyone sees those.
  - To share one charge from it, open it and use "Share with Sam". They see that charge as from "Alex’s private account",
    and it counts in the budget. They also see its
    note and photos.
  - Everyone sees a charge and the payment that pays it back (Owed to you), or neither: unlink them before you share one.
    They stay linked when their account goes private. If both accounts are private, unlink them before you share one again.
  - A private home gets no automatic value, because how many lookups are left is everyone's to see.
  - Money you move between it and a shared account is a transfer. If you pay yourself from it, give the money that came in
    an income category.
  - Pick "Everyone" to share it again, with its whole history.
  - Removing someone deletes the accounts only they see, for good, and a later sync leaves those out. What everyone saw
    of one stays in Activity, under "Sam’s former account", so past months don't change. The same goes when you remove it
    yourself. Unlinking its bank deletes its whole history, as for any bank. A charge you shared with someone who is
    removed stays shared.
  - It keeps an account out of the app for the others. Whoever runs the server can still read the database and its
    backups, or set someone a new passcode and sign in as them, which signs that person out and tells them.
- **Who owes whom**: when one of you pays from their own account for something you share, open the charge in Activity and
  pick the other's part under "Share with Sam": Half, All, or an amount. Select several to share them at once. Budget
  then shows "Sam owes you $84.50", with the charges behind it, and "Settle up" notes that it was paid. The app moves no
  money, and your budget doesn't change: it counts each charge once, whoever paid.
  - Half can be another usual split, such as 60/40: open "Everything you share with Sam" from Budget and tap Change. It
    applies to what you share from then on.
  - A part you picked as a share of the charge follows its amount when a tip is added. An amount you typed stays, up to the
    whole charge. An odd cent stays with whoever paid. A shared refund takes its part back off.
  - If a friend owes you some of a charge too, you two share only the rest. Of a split charge you share only the spending, not
    the cash back you put in Transfers.
  - Charges from an account that is Ours aren't tracked, since nobody paid them alone. Neither is paying off one
    person's card from a joint account: if joint money pays a card, mark it Ours.
  - Unlinking a bank keeps what you owe each other. Hiding a charge does too. A charge the bank takes
    back, or a pending one that never posts, drops out. One you move to Transfers later stays shared until you pick No. Removing someone forgets what you and they owed each other.
- **Backups**: nightly encrypted copies of the database to a folder of your choice. See
  [backups.md](backups.md).
- **Recent problems** (Settings > Recent problems): the newest errors and warnings from the server, such as a
  sync or backup that failed, without opening the server's log. See
  [troubleshooting.md](troubleshooting.md#reading-the-log). Not shown in demo mode.
- **Export** (Settings > Export): your transactions as a CSV for any dates (split transactions one
  row per part, money out positive as the bank sends it), and everything as one JSON file you can
  read without the app. The JSON leaves out bank access tokens, keys, Face ID, sign-ins and receipt
  photos.

## What the app never does

- It never moves money. Plaid is only asked for read-only products (transactions, investments,
  liabilities), and every suggestion is something you do yourself in your bank or brokerage.
- It never sends your data anywhere except Plaid, plus Anthropic if you turn on _Ask_ and RentCast
  (the home's address only) if you turn on home value estimates.
