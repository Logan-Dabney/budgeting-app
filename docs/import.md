# Import transactions from a file

Bring in a bank's file, or your history from YNAB, Mint or Actual. Everything starts at Settings >
Accounts > **Import transactions from a file**. You see what would be added first, and nothing is
saved until you press **Add**.

Transactions go into a bank account or a credit card. For one that isn't linked, add it first under
"Added by hand" ("Bank account (not linked)" or a credit card). [Back up](backups.md) before a big
import: there is no Undo for a whole one.

## From your bank: CSV, OFX or QFX

1. Download the file from your bank's website. OFX or QFX (Quicken) needs no setup; CSV works too.
2. Pick the account it goes into, then the file.
3. For a CSV, check which columns hold the date, description and amount. The app guesses, and
   remembers your answer for that account.
4. Check the list and press **Add**. Your auto-rules sort what comes in.

## From YNAB, Mint or Actual

One file brings in every account, with its categories, splits and notes.

| App    | How to get the file                                                                                                                                                             |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| YNAB   | On the web, use [Export Plan](https://support.ynab.com/en_us/how-to-export-plan-data-Sy_CouWA9). The download is a zip: open it and pick the file with **Register** in its name |
| Mint   | The `transactions.csv` you saved before Mint closed                                                                                                                             |
| Actual | Open "All accounts" (or one account) and choose Export from its three-dot menu, for a CSV                                                                                       |

1. Pick the file. The app sees which app it is from.
2. **Accounts**: say which of yours each one goes into, or leave it out. Ones with the same name are
   matched for you.
3. **Categories**: check where each goes. The app matches yours by name, and knows common ones
   ("Restaurants" is Dining Out). For the rest, choose one of yours, add it as a new category
   (one button does that for all of them), or let
   the app sort it: your auto-rules place those, and what no rule catches goes to Uncategorized.
4. Check the list and press **Add**.

What to know:

- **The categories count as ones you picked by hand**, so auto-rules don't move them. To let a rule
  take over, tick "Re-sort past transactions too" when you save it, then
  "Also change the ones I set by hand".
- **Transfers** between accounts go to Transfers, so they are neither spending nor income. One the
  other app had given a category (a mortgage payment, say) keeps that.
- **Splits** stay split. A part's note is cut at 200 characters, a whole transaction's at 500.
- **Starting balances, balance adjustments and $0 rows** are left out.
- **"Couldn't read"** rows are never saved: a date or amount that isn't clear, or a split with a part
  missing.
- **Mint writes a split as separate transactions**, so they come in that way. If the whole purchase is
  already in the app, for example from a bank file, it would count twice. Hide one of them in Activity afterwards.
- Budget amounts, goals, flags and labels don't come along.

## For every file

- **Rows already in the app are skipped**, so the same file, or two that overlap, add nothing twice.
- **A linked account takes only the days before its link starts.** The link brings in the rest. If the
  bank later sends one you imported, its copy replaces yours and keeps the category, split and note.
- **Balances don't change.** Reports and averages for past months do.
- A bank file can have 20,000 rows and 5 MB. Another app's can have 50,000 rows and 15 MB, with at
  most 20,000 transactions into one account.
