import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import type { Category } from '../../../shared/types/categories.ts';
import type { FundPlan } from '../../../shared/types/funds.ts';
import type { BulkChange, TransactionBefore } from '../../../shared/types/transactions.ts';
import type { CostShare, ShareChange, SharedBalance } from '../../../shared/types/shared-costs.ts';
import type { OwedPart } from '../../../shared/types/owed.ts';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { MonthPicker } from '../components/MonthPicker.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Empty } from '../components/Empty.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { MoreMenu } from '../components/MoreMenu.tsx';
import { Section } from '../components/Section.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { Toast } from '../components/Toast.tsx';
import type { ToastAction } from '../components/Toast.tsx';
import {
  BULK_TOAST_MS,
  TICK_PAUSE_MS,
  SEARCH_PAUSE_MS,
  TAX_TAG_OPTIONS,
  MAX_BULK_TRANSACTIONS,
  MAX_TRANSACTIONS,
  MAX_TRANSACTION_NOTE_LENGTH,
  MAX_TRANSACTION_NAME_LENGTH,
} from '../constants.ts';
import { restoreShare, restoreTransactions, saveChecked, undoList } from '../api/transactions.ts';
import { BulkEditSheet } from '../components/BulkEditSheet.tsx';
import { uploadReceipt, receiptObjectUrl } from '../api/receipts.ts';
import { SplitEditor } from '../components/SplitEditor.tsx';
import { SplitParts, isSplit, owedLabel, splitLabel } from '../components/SplitParts.tsx';
import { OwedEditor } from '../components/OwedEditor.tsx';
import type { OwedSaved } from '../components/OwedEditor.tsx';
import { OwedPartDetail } from '../components/OwedPartDetail.tsx';
import { PaybackSection } from '../components/PaybackSection.tsx';
import { restoreSplits } from '../api/splits.ts';
import type { SplitPart } from '../types/splits.ts';
import { WhoseFilter } from '../components/WhoseFilter.tsx';
import { WhoseTag } from '../components/WhoseTag.tsx';
import { ShareFields, peopleToShareWith, shareBody, shareProblem, startPick } from '../components/ShareFields.tsx';
import type { ShareableCharge } from '../components/ShareFields.tsx';
import { FundSelect, fundEmoji } from '../components/FundSelect.tsx';
import { dayLabel, thisMonth, monthLabel, monthBounds, shiftMonth } from '../utils/dates.ts';
import { fmt, plural, toCents } from '../utils/format.ts';
import { useSheetTop } from '../hooks/useSheetTop.ts';
import { useApi } from '../hooks/useApi.ts';
import { PersonContext } from '../hooks/usePerson.ts';
import { useSharedBalances } from '../hooks/useSharedBalances.ts';
import { useMonthsToCheck } from '../hooks/useMonthsToCheck.ts';
import { useWhoseFilter } from '../hooks/useWhose.ts';
import { useError } from '../hooks/useError.ts';
import { toError } from '../utils/errors.ts';

// A transaction, as GET /api/transactions sends it.
interface Txn {
  transaction_id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  account_name: string;
  /** Whose account it is; null = everyone's. */
  account_person_id?: number | null;
  /** 1: a private account, yours or, for a shared charge, someone else's. */
  account_private?: number;
  /** 1: only you see this one, so it counts nowhere. */
  only_you?: number;
  /** 1: everyone saw it before its account was private, so they still do. */
  stays_shared?: number;
  amount: number;
  pending: boolean | number;
  category: string | null;
  category_id: number | null;
  category_source: string | null;
  // Filtered to a category: the part of a split that counts there.
  category_amount?: number | null;
  fund: string | null;
  fund_id: number | null;
  fund_source: string | null;
  tax_tag: string | null;
  tax_tag_set: string | null;
  tax_tag_source: string | null;
  receipt_count: number;
  splits?: SplitPart[];
  /** How much of money that came in pays you back for charges. */
  pays_back?: number;
  /** Someone else in the household pays a part of it. */
  share?: CostShare | null;
  // Your own details: a note, the name you chose over the bank's, and hidden (1: not counted).
  note: string | null;
  display_name: string | null;
  hidden: number;
}

// What saving a transaction's note, name and hidden sends back.
interface DetailsSaved {
  note: string | null;
  display_name: string | null;
  hidden: number;
}

// The bank's name for it: the merchant, else the description. Rules match on this.
const bankName = (t: Txn) => t.merchant_name || t.name;
// The name the list shows: yours when you set one.
const shownName = (t: Txn) => t.display_name || bankName(t);

// What the list shows for it: your share only, when someone owes you some of it.
const yourShare = (t: Txn) =>
  owedLabel(t.splits) ? (t.splits ?? []).reduce((sum, s) => sum + toCents(s.counted), 0) / 100 : t.amount;

// The amount its row shows. Filtered to a category, only the part that counts there: of a split, or of
// money that pays you back.
const shownAmount = (t: Txn, categoryId: string) =>
  categoryId && t.category_amount != null && (isSplit(t.splits) || t.pays_back) ? t.category_amount : yourShare(t);
// Money that came in reads +$600.00.
const amountText = (amount: number) => (amount < 0 ? `+${fmt(-amount)}` : fmt(amount));

// The app couldn't place it: it needs a category, so there is none to say is right.
const needsCategory = (t: Txn) => !t.category || t.category === 'Uncategorized';

// A category you said is right, on one transaction. In another category it is a new question.
const tickKey = (t: Txn) => `${t.transaction_id} ${t.category_id}`;

// "Changed 5 transactions. 1 split or owed one kept its category and fund."
function bulkMessage({ changed, kept, missing, not_shared: notShared }: BulkChange) {
  const said = [changed ? `Changed ${plural(changed, 'transaction')}.` : 'Nothing changed.'];
  if (kept) said.push(`${kept} split or owed ${kept === 1 ? 'one kept its' : 'ones kept their'} category and fund.`);
  if (notShared) said.push(`${notShared} couldn’t be shared: not spending, or not from an account of one of you.`);
  if (missing) said.push(`${missing} ${missing === 1 ? 'is' : 'are'} no longer here.`);
  return said.join(' ');
}

// A rule a Save made or changed, with what it replaced: the merchant's rules as they were (a category
// Save: a list, empty when it replaced none) or the rule before it changed (a fund Save: null when there
// was none). Undo hands both back to the server, which puts the old rules back in their places.
interface RuleChange {
  id: number;
  pattern: string;
  previous: Record<string, unknown>[] | Record<string, unknown> | null;
}

// What changing a transaction's category sends back.
interface CategorySaved {
  category_id?: number;
  rule?: RuleChange & { recategorized: number };
}

// What picking a fund for a transaction sends back.
interface FundSaved {
  fund?: string | null;
  rule?: RuleChange & { moved: number };
}

// The auto-rule that sorted a transaction into its category.
interface SortingRule {
  id: number;
  pattern: string;
  min_amount: number | null;
  max_amount: number | null;
}

// What the transaction sheet's Save sent back, for each part it changed, and every rule change
// it made in order (a retry after a failure can change the same rule again).
interface SheetSaved {
  category?: CategorySaved;
  fund?: FundSaved;
  tax?: boolean;
  /** How it is shared was saved, with how it was before the first Save. */
  share?: ShareChange;
  rules: RuleChange[];
  /** Who owes you for it was saved too: the parts it has since. */
  splits?: SplitPart[];
}

// The value of "Let the app decide" in the category, fund and tax pickers, and its one wording.
const AUTO = 'auto';
const LET_THE_APP_DECIDE = 'Let the app decide';
// The list's tax marker. Not 🧾, which is the Bills category's icon.
const TAX_MARK = '🏛️';

export default function Activity({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  const month = params.get('month') || thisMonth();
  const categoryId = params.get('category_id') || '';
  // The search text lives here while you type, and rides along in the address when the month
  // changes (the screen starts afresh for each month).
  const [q, setQ] = useState(params.get('q') || '');
  // Search every month on the server, not just this one.
  const allMonths = params.get('all') === '1';
  const showHidden = params.get('hidden') === '1';
  // Select: tapping a row picks it, to change several at once.
  const selecting = params.get('select') === '1';
  // The list to check (#/activity?check=1): the categories the app picked, this month and last, or only
  // the month Month end sent you here for.
  const checking = params.get('check') === '1';
  const checkMonth = checking ? params.get('month') : null;
  // Whose accounts; the list to check has everyone's.
  const { whose: whoseParam, whoseWord } = useWhoseFilter(params);
  const whose = checking ? '' : whoseParam;
  const [selected, setSelected] = useState<Txn | null>(null);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    action?: ToastAction;
    ms?: number;
  } | null>(null);
  // A message above the tab bar. Its action closes it first.
  const say = (message: string, action?: ToastAction, ms?: number) =>
    setToast(
      message
        ? {
            id: Date.now(),
            message,
            ms,
            action: action && {
              label: action.label,
              onSelect: () => {
                setToast(null);
                action.onSelect();
              },
            },
          }
        : null,
    );

  const setParam = (changes: Record<string, string>, options?: { replace: boolean }) => {
    const next = Object.fromEntries(params);
    Object.assign(next, changes);
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    if (options) navigate('activity', next, options);
    else navigate('activity', next);
  };

  const { from } = monthBounds(checking && !checkMonth ? shiftMonth(month, -1) : month);
  const { to } = monthBounds(month);
  const needle = q.trim();
  // Searching every month asks the server, once typing pauses for a moment.
  const [serverNeedle, setServerNeedle] = useState(needle);
  useEffect(() => {
    if (!allMonths) return;
    const timer = setTimeout(() => setServerNeedle(needle), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [allMonths, needle]);
  const query = new URLSearchParams({
    ...(allMonths ? { q: serverNeedle } : { from, to }),
    // What can be said to be right at once.
    limit: String(checking ? MAX_BULK_TRANSACTIONS : MAX_TRANSACTIONS),
    ...(checking ? { to_check: 'true' } : {}),
    ...(categoryId ? { category_id: categoryId } : {}),
    ...(whose ? { person: whose } : {}),
    ...(showHidden && !checking ? { show_hidden: 'true' } : {}),
  });
  const txns = useApi<Txn[]>(
    // All months with nothing typed: nothing to look for yet.
    async () => (allMonths && !serverNeedle ? [] : api(`/transactions?${query}`)),
    [month, categoryId, whose, showHidden, allMonths, allMonths && serverNeedle],
  );
  // Typed text the server hasn't searched yet, or is still searching.
  const searching = allMonths && Boolean(needle) && (serverNeedle !== needle || txns.loading);
  const toCheck = useMonthsToCheck();
  const reload = () => {
    txns.reload();
    toCheck.reload();
  };
  const cats = useApi<Category[]>(() => api('/categories'), []);
  const funds = useApi<FundPlan>(() => api('/funds'), []);
  const shared = useSharedBalances();
  const me = useContext(PersonContext);
  /** "Sam’s part $45.00", for the row of a shared charge. */
  const sharedPart = ({ owed_by: owedBy, amount }: CostShare) => {
    const name = shared.data?.find((p) => p.person_id === owedBy)?.name;
    const whose = owedBy === me?.id ? 'your' : name ? `${name}’s` : 'shared';
    return `${whose} part ${fmt(Math.abs(amount))}`;
  };

  // The ones just said to be right, by transaction and category: gone from the list at once, while it saves.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const filtered = useMemo(() => {
    const lower = needle.toLowerCase();
    const list = (txns.data ?? []).filter((t) => !checking || !ticked.has(tickKey(t)));
    const words = (t: Txn) =>
      [t.display_name, t.merchant_name, t.name, t.note, ...(t.splits ?? []).map((s) => s.owed_by)].join(' ');
    return lower ? list.filter((t) => words(t).toLowerCase().includes(lower)) : list;
  }, [txns.data, needle, checking, ticked]);

  // What's picked belongs to the list you picked it from: another search, filter or month starts over,
  // so nothing out of sight changes.
  const listKey = JSON.stringify([month, categoryId, whose, showHidden, allMonths, needle]);
  const [picked, setPicked] = useState<{ listKey: string; ids: ReadonlySet<string> }>({ listKey, ids: new Set() });
  if (picked.listKey !== listKey) setPicked({ listKey, ids: new Set() });
  const chosen =
    selecting && picked.listKey === listKey ? filtered.filter((t) => picked.ids.has(t.transaction_id)) : [];
  const chosenIds = new Set(chosen.map((t) => t.transaction_id));
  const pick = (ids: Iterable<string>) => setPicked({ listKey, ids: new Set(ids) });
  const [bulkEditing, setBulkEditing] = useState(false);
  // Back can leave Select with the sheet open.
  if (bulkEditing && !selecting) setBulkEditing(false);
  // Focus follows into Select and back out, for keyboard and VoiceOver users: what they pressed is gone.
  const selectTools = useRef<HTMLDivElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const wasSelecting = useRef(selecting);
  useEffect(() => {
    if (selecting === wasSelecting.current) return;
    wasSelecting.current = selecting;
    const next = selecting ? selectTools.current : menuBox.current?.querySelector('button');
    next?.focus({ preventScroll: true });
  }, [selecting]);
  const pickable = Math.min(filtered.length, MAX_BULK_TRANSACTIONS);

  const groups = useMemo(() => {
    const map = new Map<string, Txn[]>();
    for (const t of filtered) {
      let day = map.get(t.date);
      if (!day) map.set(t.date, (day = []));
      day.push(t);
    }
    return [...map.entries()];
  }, [filtered]);

  // The message bar. While a sheet is open it goes inside the sheet, so keyboard and VoiceOver
  // users, who are kept in the sheet, can reach its Undo.
  const toastBar = toast && (
    <Toast key={toast.id} message={toast.message} action={toast.action} ms={toast.ms} onClose={() => setToast(null)} />
  );

  const categoryName = cats.data?.find((c) => String(c.id) === categoryId)?.name;
  // What the list is narrowed to, after "Nothing matches…" and "No transactions".
  const narrowed = `${categoryName ? ` in ${categoryName}` : ''}${whose ? ` on ${whoseWord} accounts` : ''}`;

  const setHidden = async (t: Txn, hidden: boolean) => {
    try {
      await api(`/transactions/${encodeURIComponent(t.transaction_id)}/details`, { method: 'PATCH', body: { hidden } });
      // The sheet may still be open on it.
      setSelected((s) => (s?.transaction_id === t.transaction_id ? { ...s, hidden: hidden ? 1 : 0 } : s));
      say(hidden ? 'Hidden again.' : 'Shown again. It counts in your budget once more.');
    } catch (err) {
      say(`Couldn't undo: ${toError(err).message}`);
    }
    reload();
  };

  const startSelecting = () => {
    setToast(null);
    pick([]);
    setParam({ select: '1', q: needle });
  };
  const stopSelecting = () => {
    pick([]);
    setParam({ select: '', q: needle }, { replace: true });
  };
  const togglePick = (t: Txn) => {
    const ids = new Set(chosenIds);
    if (!ids.delete(t.transaction_id)) {
      if (ids.size >= MAX_BULK_TRANSACTIONS) return say(`You can change up to ${MAX_BULK_TRANSACTIONS} at a time.`);
      ids.add(t.transaction_id);
    }
    pick(ids);
  };
  const undoBulk = async (before: TransactionBefore[]) => {
    try {
      const left = before.length - (await restoreTransactions(before)).restored;
      say(
        left
          ? `Put back, but ${left} changed since and stayed as ${left === 1 ? 'it is' : 'they are'}.`
          : 'Put back as they were.',
      );
    } catch (err) {
      // What it was is only kept here, so it can be tried again.
      say(
        `Couldn't undo: ${toError(err).message}`,
        { label: 'Try again', onSelect: () => undoBulk(before) },
        BULK_TOAST_MS,
      );
    }
    reload();
    funds.reload();
  };

  // "The category is right", for one row or all of them. They leave the list at once and come back if it
  // couldn't be saved. Undo takes back the last tap, then the one before it, as long as you stay here.
  const checkList = useRef<HTMLDivElement>(null);
  const intro = useRef<HTMLParagraphElement>(null);
  const marked = useRef<Txn[][]>([]);
  const setGone = (list: Txn[], gone: boolean) =>
    setTicked((was) => {
      const now = new Set(was);
      for (const t of list) {
        if (gone) now.add(tickKey(t));
        else now.delete(tickKey(t));
      }
      return now;
    });
  const undoLast = (label: string) => (marked.current.length ? { label, onSelect: undoRight } : undefined);
  const markRight = async (list: Txn[]) => {
    setGone(list, true);
    try {
      await saveChecked(list.map((t) => ({ transaction_id: t.transaction_id, category_id: t.category_id })));
      marked.current.push(list);
      say(`Marked ${list.length} as right.`, undoLast('Undo'), BULK_TOAST_MS);
    } catch (err) {
      setGone(list, false);
      say(`Couldn't save: ${toError(err).message}`, { label: 'Try again', onSelect: () => markRight(list) });
    }
    reload();
  };
  const undoRight = async () => {
    const list = marked.current.pop();
    if (!list) return;
    intro.current?.focus({ preventScroll: true });
    try {
      await saveChecked(list.map((t) => ({ transaction_id: t.transaction_id, category_id: null })));
      say(`${list.length === 1 ? 'It’s' : 'They’re'} back on the list.`, undoLast('Undo one more'), BULK_TOAST_MS);
    } catch (err) {
      marked.current.push(list);
      say(`Couldn't undo: ${toError(err).message}`, undoLast('Try again'), BULK_TOAST_MS);
    }
    // Also after a failure: it may have been saved, and the list says which are left.
    setGone(list, false);
    reload();
  };
  // The row you ticked is gone: the keyboard goes on from the next one's ✓, or from the top.
  const lastTick = useRef(-TICK_PAUSE_MS);
  const tick = (t: Txn, button: HTMLElement) => {
    if (performance.now() - lastTick.current < TICK_PAUSE_MS) return;
    lastTick.current = performance.now();
    const buttons = [...(checkList.current?.querySelectorAll<HTMLElement>('.check-btn') ?? [])];
    const at = buttons.indexOf(button);
    (buttons[at + 1] ?? buttons[at - 1] ?? intro.current)?.focus({ preventScroll: true });
    markRight([t]);
  };
  // The row whose sheet you had open can leave the list with what you changed: then from the top too.
  const openedRow = useRef(false);
  useEffect(() => {
    if (!checking || selected || !openedRow.current || document.activeElement !== document.body) return;
    openedRow.current = false;
    intro.current?.focus({ preventScroll: true });
  }, [checking, selected, filtered]);

  // Undo "Remove the split": save the parts it had again.
  const putSplitBack = async (t: Txn) => {
    try {
      await restoreSplits(t.transaction_id, t.splits ?? []);
      say('Split put back.');
    } catch (err) {
      say(`Couldn't undo: ${toError(err).message}`);
    }
    reload();
  };

  // Undo the sheet's Save: each rule change, last first (a rule the Save made goes away, one it
  // changed comes back as it was, and the server re-sorts what they moved), then the
  // transaction's tax tag, fund and category (and the split it had) go back to how they were.
  const undoSave = async (t: Txn, res: SheetSaved) => {
    const path = `/transactions/${encodeURIComponent(t.transaction_id)}`;
    // A step that fails doesn't stop the transaction's own steps; the first error is shown.
    let failed: unknown = null;
    const step = async (run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (err) {
        failed ??= err;
      }
    };
    // Each rule undo needs the one after it to have gone back, so they stop at a failure.
    await step(async () => {
      for (const rule of [...res.rules].reverse()) {
        await api(`/rules/${rule.id}/undo`, { method: 'POST', body: { previous: rule.previous } });
      }
    });
    if (res.tax) await step(() => api(`${path}/tax`, { method: 'PUT', body: { tag: t.tax_tag_set } }));
    if (res.fund) {
      await step(() =>
        api(`${path}/fund`, { method: 'PUT', body: { fund_id: t.fund_source === 'user' ? t.fund_id : AUTO } }),
      );
    }
    const had = t.splits ?? [];
    const parts = () => step(() => restoreSplits(t.transaction_id, had, res.splits ?? had));
    // A charge that had no parts loses them first, since one someone owes you a part of can't go back to
    // Transfers. One that had parts gets them after its category, which would replace them.
    if (res.splits && !had.length) await parts();
    if (res.category) {
      await step(() =>
        api(path, { method: 'PATCH', body: { category_id: t.category_source === 'user' ? t.category_id : null } }),
      );
    }
    if (had.length && (res.category || res.splits)) await parts();
    // Last: how much of it there is to share depends on its category and parts.
    const { share } = res;
    if (share) await step(() => restoreShare(share.before));
    // The sheet stays open after some saves: it shows the charge as it was again.
    setSelected((s) => (s?.transaction_id === t.transaction_id ? t : s));
    say(failed ? `Couldn't undo all of it: ${toError(failed).message}` : 'Put back as it was.');
    reload();
    if (res.fund) funds.reload();
  };

  const menuItems = [
    ...(selecting || !filtered.length ? [] : [{ label: 'Select several', onSelect: startSelecting }]),
    ...(checking
      ? []
      : [
          {
            label: showHidden ? 'Stop showing hidden' : 'Show hidden',
            onSelect: () => setParam({ hidden: showHidden ? '' : '1', q: needle }),
          },
        ]),
  ];
  // Everything to check, on this list or behind the card that leads to it, and in the month it leaves out.
  const allToCheck = toCheck.months.reduce((sum, m) => sum + m.count, 0);
  const leftToCheck = checkMonth ? (toCheck.months.find((m) => m.month === checkMonth)?.count ?? 0) : allToCheck;
  const elsewhere = allToCheck - leftToCheck;
  const right = filtered.filter((t) => !needsCategory(t));
  // It came full, so there are more behind these.
  const moreToCheck = checking && (txns.data?.length ?? 0) >= MAX_BULK_TRANSACTIONS;
  const allChecked = checking && txns.data && !txns.error && !moreToCheck && filtered.length === 0;
  // Until it's known whether the card is there, nothing below it shows, so nothing moves under a tap.
  const settling = !checking && !toCheck.ready;
  // Back goes to the month you came from.
  const cameFrom = params.get('back');

  return (
    <>
      <Header
        title={checking ? 'To check' : 'Activity'}
        back={
          checking
            ? checkMonth
              ? { href: `#/month-end?month=${checkMonth}`, label: 'Month end' }
              : { href: cameFrom ? `#/activity?month=${cameFrom}` : '#/activity', label: 'Activity' }
            : undefined
        }
      >
        <div ref={menuBox}>{menuItems.length > 0 && <MoreMenu label="More Activity options" items={menuItems} />}</div>
      </Header>
      {checking ? (
        <>
          <p className="muted to-check-intro" ref={intro} tabIndex={-1}>
            {allChecked
              ? checkMonth
                ? `Nothing left to check in ${monthLabel(checkMonth)}.`
                : 'All checked. When the app picks a category for something new, it shows up here.'
              : `${checkMonth ? `${monthLabel(checkMonth)}. ` : ''}${
                  selecting
                    ? ''
                    : txns.data && filtered.length > 0 && !right.length
                      ? 'Tap a row to give it a category.'
                      : 'Tap ✓ if the category is right, or tap the row to change it.'
                }`}
          </p>
          {allChecked && checkMonth && elsewhere > 0 && (
            <button className="link check-rest" onClick={() => navigate('activity', { check: '1' })}>
              Check the {elsewhere.toLocaleString()} in the other month
            </button>
          )}
        </>
      ) : settling ? null : (
        <>
          {leftToCheck > 0 && !selecting && !allMonths && (
            <button
              className="card settings-row to-check-card"
              onClick={() => navigate('activity', { check: '1', ...(month !== thisMonth() ? { back: month } : {}) })}
            >
              <span className="cat-icon sm" aria-hidden="true">
                👀
              </span>
              <span className="to-check-text">
                <strong>
                  {leftToCheck.toLocaleString()} to check{whose && ', all accounts'}
                </strong>
                <span className="muted small">The app picked these categories</span>
              </span>
              <svg className="row-chevron" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          )}
          {allMonths ? (
            <div className="all-months">
              <span>All months</span>
              <button className="link" onClick={() => setParam({ all: '', q: needle })}>
                Back to {monthLabel(month)}
              </button>
            </div>
          ) : (
            <MonthPicker month={month} onChange={(m) => setParam({ month: m, q: needle })} />
          )}
          <WhoseFilter value={whose} onChange={(value) => setParam({ whose: value, q: needle })} />
          <div className="filters">
            <input
              type="search"
              placeholder="Search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search transactions"
            />
            <select
              value={categoryId}
              onChange={(e) => setParam({ category_id: e.target.value, q: needle })}
              aria-label="Filter by category"
            >
              <option value="">All categories</option>
              {cats.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      {selecting && (
        <div className="select-tools" ref={selectTools} tabIndex={-1} role="group" aria-label="Select transactions">
          <span className="muted">{checking ? 'Tap to pick.' : 'Search first, then tap to pick.'}</span>
          <button
            className="link"
            disabled={!pickable}
            onClick={() =>
              pick(chosen.length >= pickable ? [] : filtered.slice(0, pickable).map((t) => t.transaction_id))
            }
          >
            {pickable > 0 && chosen.length >= pickable
              ? 'Select none'
              : filtered.length > pickable
                ? `Select first ${pickable}`
                : `Select all ${pickable || ''}`}
          </button>
        </div>
      )}
      <ErrorNote error={txns.error} onRetry={txns.reload} />
      {!checking && (txns.data?.length ?? 0) >= MAX_TRANSACTIONS && (
        <p className="note" role="status">
          Showing the newest {MAX_TRANSACTIONS.toLocaleString()} transactions
          {allMonths ? '' : ` for ${monthLabel(month)}`}.{categoryId ? '' : ' Pick a category to see older ones.'}
        </p>
      )}
      {/* Waiting on the server for a search of every month counts as loading too. */}
      {(searching ||
        settling ||
        (!txns.data && txns.loading) ||
        // The next ones are on their way.
        (moreToCheck && !filtered.length && !txns.error)) && <LoadingRows label="Loading transactions" rows={6} />}
      {settling ? null : allMonths && !needle ? (
        <Empty>Type what to look for.</Empty>
      ) : txns.data && !searching && !checking && filtered.length === 0 ? (
        <Empty>
          {needle ? (
            <>
              Nothing matches “{needle}”{narrowed} {allMonths ? 'in any month' : `in ${monthLabel(month)}`}.
              {!allMonths && (
                <>
                  {' '}
                  <button className="link" onClick={() => setParam({ all: '1', q: needle })}>
                    Search all months
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              No transactions{narrowed} for {monthLabel(month)}.
              {!narrowed && txns.data.length === 0 && (
                <>
                  {' '}
                  They show up here once a linked bank syncs, or after you import a bank file under{' '}
                  <a href="#/settings/accounts">Settings › Accounts</a>.
                </>
              )}
            </>
          )}
        </Empty>
      ) : null}
      <div ref={checkList}>
        {(settling || (allMonths && !needle) ? [] : groups).map(([date, list]) => (
          <section key={date} className="day">
            <h3>{dayLabel(date, { withYear: allMonths })}</h3>
            <ul className="card list tight">
              {list.map((t) => {
                const split = isSplit(t.splits);
                const owed = owedLabel(t.splits);
                // Parts in one category count there, whatever category the charge itself has.
                const whole = owed && !split ? t.splits?.[0] : undefined;
                const category = whole ? whole.category : t.category;
                const picked = !whole || whole.category_id === t.category_id;
                // Filtered to a category: show just the part that counts there.
                const part = split && categoryId && t.category_amount != null;
                const amount = shownAmount(t, categoryId);
                // The funds a split's parts come out of. One reads like a plain fund row ("🚗 Car upkeep");
                // more show each fund's emoji ("🚗🏠 funds").
                const splitFunds = [
                  ...new Map((t.splits ?? []).flatMap((s) => (s.fund ? [[s.fund_id, s.fund] as const] : []))),
                ];
                const splitFund =
                  splitFunds.length === 1
                    ? `${fundEmoji(funds.data, splitFunds[0][0])} ${splitFunds[0][1]}`
                    : `${splitFunds.map(([id]) => fundEmoji(funds.data, id)).join('')} funds`;
                return (
                  <li key={t.transaction_id} className={checking ? 'to-check-row' : undefined}>
                    <button
                      className={t.hidden ? 'txn hidden-txn' : 'txn'}
                      {...(selecting ? { role: 'checkbox', 'aria-checked': chosenIds.has(t.transaction_id) } : {})}
                      onClick={() => {
                        if (selecting) return togglePick(t);
                        setToast(null);
                        openedRow.current = true;
                        setSelected(t);
                      }}
                    >
                      {selecting && <span className="pick-mark" aria-hidden="true" />}
                      <CategoryIcon name={part ? categoryName : split ? 'Split' : category} small />
                      <div className="txn-main">
                        <span className="txn-name-row">
                          <span className="txn-name">{shownName(t)}</span>
                          {t.pending ? <span className="pill pending">Pending</span> : null}
                        </span>
                        {t.display_name && <span className="txn-raw muted">{bankName(t)}</span>}
                        <span className="txn-meta muted">
                          {t.hidden ? 'Hidden · ' : ''}
                          {t.only_you ? 'Only you · ' : ''}
                          {part ? (
                            `Part of a ${fmt(Math.abs(t.amount))} split`
                          ) : split ? (
                            `Split · ${splitLabel(t.splits ?? [])}`
                          ) : (
                            <>
                              {checking && needsCategory(t) ? 'Needs a category' : category || 'Uncategorized'}
                              {picked && t.category_source === 'user'
                                ? ' · set by you'
                                : picked && t.category_source === 'rule'
                                  ? ' · your rule'
                                  : ''}
                            </>
                          )}
                          {owed ? ` · ${owed}` : ''}
                          {t.share ? ` · ${sharedPart(t.share)}` : ''}
                          {t.pays_back
                            ? -t.amount > t.pays_back
                              ? ` · ${fmt(t.pays_back)} pays you back`
                              : ' · pays you back'
                            : ''}
                          {t.splits?.length
                            ? splitFunds.length
                              ? ` · ${splitFund}`
                              : ''
                            : t.fund
                              ? ` · ${fundEmoji(funds.data, t.fund_id)} ${t.fund}`
                              : ''}
                          {t.tax_tag || t.splits?.some((s) => s.tax_tag && s.tax_tag !== 'none')
                            ? ` · ${TAX_MARK} tax`
                            : ''}
                          {t.receipt_count
                            ? ` · 📎 ${t.receipt_count > 1 ? `${t.receipt_count} photos` : 'photo'}`
                            : ''}
                          {t.note ? ' · 📝 note' : ''}
                        </span>
                      </div>
                      <span className={amount < 0 ? 'amount pos' : 'amount'}>{amountText(amount)}</span>
                    </button>
                    {checking && !selecting && !needsCategory(t) && (
                      <button
                        className="check-btn"
                        aria-label={`Mark ${category} as right for ${shownName(t)}, ${amountText(amount)}`}
                        onClick={(e) => tick(t, e.currentTarget)}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M5 12.5l4.5 4.5L19 7.5" />
                        </svg>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {checking && !selecting && right.length > 0 && (
        <button
          className="primary check-all"
          onClick={() => {
            intro.current?.focus({ preventScroll: true });
            markRight(right);
          }}
        >
          {right.length < filtered.length
            ? `The ${right.length} with a ✓ ${right.length === 1 ? 'looks' : 'look'} right`
            : right.length === 1
              ? 'It looks right'
              : `All ${right.length} look right`}
        </button>
      )}
      {moreToCheck && filtered.length > 0 && (
        <p className="muted small">The newest {MAX_BULK_TRANSACTIONS} are here. The rest follow as you check these.</p>
      )}
      {!checking && !allMonths && needle && filtered.length > 0 && (
        <p className="search-more">
          <button className="link" onClick={() => setParam({ all: '1', q: needle })}>
            Search all months for “{needle}”
          </button>
        </p>
      )}
      {selecting && (
        <div className="select-bar" role="group" aria-label="Selected transactions">
          <span role="status">
            <strong>{chosen.length} selected</strong>
            {chosen.length > 0 && (
              <span className="muted">
                {amountText(chosen.reduce((sum, t) => sum + toCents(shownAmount(t, categoryId)), 0) / 100)}
              </span>
            )}
          </span>
          <button className="link" onClick={stopSelecting}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!chosen.length || !cats.data || !(funds.data || funds.error) || !(shared.data || shared.error)}
            onClick={() => {
              setToast(null);
              setBulkEditing(true);
            }}
          >
            Change
          </button>
        </div>
      )}
      {bulkEditing && chosen.length > 0 && cats.data && (
        <BulkEditSheet
          txns={chosen}
          categories={cats.data}
          funds={funds.data}
          people={shared.data ?? []}
          onClose={() => setBulkEditing(false)}
          onSaved={(res) => {
            const before = undoList(res.before, chosen);
            setBulkEditing(false);
            stopSelecting();
            say(
              bulkMessage(res),
              before.length ? { label: 'Undo', onSelect: () => undoBulk(before) } : undefined,
              BULK_TOAST_MS,
            );
            reload();
            funds.reload();
          }}
        />
      )}
      {/* Wait for the funds and who you share with too, so the sheet's form doesn't change under it as they arrive. */}
      {selected && cats.data && (funds.data || funds.error) && (shared.data || shared.error) && (
        <Recategorize
          txn={selected}
          categories={cats.data}
          funds={funds.data}
          people={shared.data ?? []}
          onClose={() => setSelected(null)}
          onSaved={(res) => {
            const txn = selected;
            setSelected(null);
            const said: string[] = [];
            const saved = res.category;
            const cat = cats.data?.find((c) => c.id === saved?.category_id)?.name;
            if (saved?.rule) {
              const n = saved.rule.recategorized;
              said.push(
                `Rule made: “${saved.rule.pattern}” goes to ${cat}.${n ? ` ${plural(n, 'other transaction')} moved.` : ''}`,
              );
            } else if (saved) {
              said.push(cat ? `Moved to ${cat}.` : 'Saved.');
            }
            const fund = res.fund;
            if (fund) {
              const n = fund.rule?.moved ?? 0;
              said.push(
                fund.rule
                  ? `Rule saved: “${fund.rule.pattern}” is paid from ${fund.fund}.${n > 0 ? ` ${plural(n, 'other transaction')} moved.` : ''}`
                  : fund.fund
                    ? `Paid from ${fund.fund}. It no longer counts against your budget.`
                    : 'Not paid from a fund.',
              );
              funds.reload();
            }
            if (res.tax) said.push('Tax tag saved.');
            if (res.share)
              said.push(res.share.share ? `Shared: ${sharedPart(res.share.share)}.` : 'Not shared any more.');
            say(said.join(' '), { label: 'Undo', onSelect: () => undoSave(txn, res) });
            reload();
          }}
          onOwedSaved={(res) => {
            const txn = selected;
            const saved = {
              splits: res.now,
              rules: [],
              fund: res.fund ? {} : undefined,
              tax: res.tax,
              category: res.category_id ? { category_id: res.category_id } : undefined,
            };
            setSelected(null);
            say(res.message, { label: 'Undo', onSelect: () => undoSave(txn, saved) });
            reload();
            if (res.fund) funds.reload();
          }}
          // The sheet stays open: only what changed is updated on it.
          onOwedChanged={(part) => {
            const now = (s: SplitPart) =>
              s.id === part.split_id
                ? {
                    ...s,
                    paid_back: part.paid_back,
                    owed_closed_on: part.closed_on,
                    counted: part.closed_on ? part.remaining : 0,
                  }
                : s;
            setSelected((t) => (t?.transaction_id === part.transaction_id ? { ...t, splits: t.splits?.map(now) } : t));
            reload();
          }}
          onPaysBackChanged={(paysBack) => {
            const id = selected.transaction_id;
            setSelected((t) => (t?.transaction_id === id ? { ...t, pays_back: paysBack } : t));
            reload();
          }}
          onSplitSaved={(removed) => {
            const txn = selected;
            setSelected(null);
            if (removed) say('Split removed.', { label: 'Undo', onSelect: () => putSplitBack(txn) });
            else say('Split saved.');
            reload();
          }}
          onChanged={reload}
          toastBar={toastBar}
          onReceiptDeleted={(id, putBack) =>
            say('Photo deleted.', {
              label: 'Undo',
              onSelect: async () => {
                try {
                  await api(`/receipts/${id}/restore`, { method: 'POST' });
                  putBack();
                  say('Photo put back.');
                } catch (err) {
                  say(`Couldn't undo: ${toError(err).message}`);
                }
                reload();
              },
            })
          }
          onDetailsSaved={(res, keepOpen) => {
            const txn = selected;
            // With picks not saved yet, the sheet stays open on them.
            setSelected(keepOpen ? { ...txn, ...res } : null);
            if (res.hidden && !txn.hidden) {
              say('Hidden. It no longer counts anywhere.', { label: 'Undo', onSelect: () => setHidden(txn, false) });
            } else if (!res.hidden && txn.hidden) {
              say('Shown again. It counts in your budget once more.', {
                label: 'Undo',
                onSelect: () => setHidden(txn, true),
              });
            } else {
              say('Saved.');
            }
            reload();
          }}
        />
      )}
      {!selected && toastBar}
    </>
  );
}

function Recategorize({
  txn,
  categories,
  funds,
  people,
  onClose,
  onSaved,
  onChanged,
  toastBar,
  onReceiptDeleted,
  onSplitSaved,
  onOwedSaved,
  onOwedChanged,
  onPaysBackChanged,
  onDetailsSaved,
}: {
  txn: Txn;
  categories: Category[];
  funds: FundPlan | null;
  /** Everyone else who uses the app; empty when nobody does. */
  people: SharedBalance[];
  onClose: () => void;
  onSaved: (res: SheetSaved) => void;
  onChanged: () => void;
  /** Activity's message bar, shown inside the sheet while it's open. */
  toastBar: ReactNode;
  onReceiptDeleted: (id: number, putBack: () => void) => void;
  /** A split saved, or removed (with the parts it had). */
  onSplitSaved: (removed?: SplitPart[]) => void;
  onOwedSaved: (res: OwedSaved) => void;
  /** A payment linked or unlinked, or a part you stopped (or started) expecting. */
  onOwedChanged: (part: OwedPart) => void;
  /** Money that came in was linked or unlinked: how much of it pays you back now. */
  onPaysBackChanged: (paysBack: number) => void;
  /** Rename or Hide saved; keepOpen when the sheet has picks you haven't saved yet. */
  onDetailsSaved: (res: DetailsSaved, keepOpen: boolean) => void;
}) {
  const split = isSplit(txn.splits);
  const owedParts = (txn.splits ?? []).filter((s) => s.owed_by);
  const isOwed = owedParts.length > 0;
  // Naming who owes you, or looking at what one of them owes.
  const [owing, setOwing] = useState(false);
  const [owedPart, setOwedPart] = useState<OwedPart | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [editing, setEditing] = useState(false);
  // Rules match the bank's name, not the one you gave it.
  const who = bankName(txn);
  const title = shownName(txn);

  // Category. A split starts with no pick ("put it all in one category" is a choice you make);
  // AUTO hands it back to the app.
  const startCategory = split ? '' : String((isOwed ? txn.splits?.[0].category_id : txn.category_id) ?? '');
  const [categoryId, setCategoryId] = useState(startCategory);
  // A rule is the usual wish for one charge, not for one you split.
  const [remember, setRemember] = useState(!split && !txn.only_you);
  const [applyPast, setApplyPast] = useState(true);
  const [others, setOthers] = useState<number | null>(null);
  // The auto-rule that sorted it, when one did. Its words may be shorter than this name
  // ("Shell" for "Shell Oil Change"); only the plain rule for this name is changed by "Always put".
  const [sortedBy, setSortedBy] = useState<SortingRule | null>(null);
  const ownRule =
    sortedBy != null &&
    sortedBy.min_amount == null &&
    sortedBy.max_amount == null &&
    sortedBy.pattern.toLowerCase() === who.toLowerCase();
  // Other merchants a rule for this one would also catch (it matches any name containing it).
  const [alsoCatches, setAlsoCatches] = useState<{ names: string[]; more: boolean }>({ names: [], more: false });
  // Sinking fund: a fund id, '' for none, or AUTO.
  const startFund = txn.fund_id ? String(txn.fund_id) : '';
  const [fundId, setFundId] = useState(startFund);
  const [rememberFund, setRememberFund] = useState(false);
  // Tax tag: a tag, 'none', or AUTO.
  const startTax = txn.tax_tag_set ?? (txn.tax_tag_source === 'auto' ? (txn.tax_tag ?? 'none') : 'none');
  const [taxTag, setTaxTag] = useState(startTax);

  const categoryChanged = categoryId !== startCategory && categoryId !== '';
  const fundChanged = fundId !== startFund;
  const taxChanged = taxTag !== startTax;
  // Sharing it with someone else who uses the app: spending, paid from an account of one of you.
  const myId = useContext(PersonContext)?.id;
  const paidBy = txn.share?.paid_by ?? txn.account_person_id ?? null;
  const isSpending = (id: number | null) => (categories.find((c) => c.id === id)?.kind ?? 'expense') === 'expense';
  // What there is to share: without what a friend owes you, and of a split one only the spending.
  const household = txn.splits?.length
    ? txn.splits.reduce((sum, s) => sum + (isSpending(s.category_id) ? toCents(s.counted) : 0), 0) / 100
    : txn.amount;
  const charge: ShareableCharge | null =
    paidBy !== null && myId !== undefined ? { paidBy, myId, amount: household } : null;
  const shareWith = charge ? peopleToShareWith(charge, people) : [];
  const start = charge && shareWith.length ? startPick(charge, txn.share ?? null, shareWith) : null;
  const [sharePick, setSharePick] = useState(start);
  const isShared = Boolean(txn.share);
  const spending = Boolean(txn.splits?.length) || isSpending(Number(categoryId) || null);
  const canShare = !txn.pays_back && toCents(household) !== 0 && (isShared || (spending && !txn.hidden));
  // Shared between two others: nothing of it is yours to change.
  const othersShare = txn.share && txn.share.paid_by !== myId && txn.share.owed_by !== myId;
  // By what Save would send: who with, before how much, is no change yet.
  const sendsShare = (pick: typeof start) => charge && pick && JSON.stringify(shareBody(pick, charge, shareWith));
  const shareChanged = canShare && sendsShare(sharePick) !== sendsShare(start);
  const shareError = charge && sharePick && shareChanged ? shareProblem(sharePick, charge) : null;
  const changed = categoryChanged || fundChanged || taxChanged || shareChanged;
  // Rule options only once you pick a different category.
  const showRule = categoryChanged && categoryId !== AUTO;
  const chosenCategory = categories.find((c) => String(c.id) === categoryId)?.name;

  // What Save has already sent, so a retry after a failure doesn't send it twice.
  // What Save has sent for each part, as the body it sent, and what came back. After a failure
  // a part is sent again only if you changed it since, back to how it started included.
  const sent = useRef<{
    category?: { body: string; res: CategorySaved };
    fund?: { body: string; res: FundSaved };
    tax?: { body: string; res: true };
    share?: { body: string; res: ShareChange };
  }>({});
  // Every rule change Save made, in order, for Undo.
  const ruleChanges = useRef<RuleChange[]>([]);
  // How it was shared before Save first changed that, for Undo.
  const sharedBefore = useRef<ShareChange['before'] | null>(null);
  const sentAnything = () => Object.keys(sent.current).length > 0;
  const result = (): SheetSaved => ({
    category: sent.current.category?.res,
    fund: sent.current.fund?.res,
    tax: Boolean(sent.current.tax),
    share: sent.current.share && { ...sent.current.share.res, before: sharedBefore.current! },
    rules: [...ruleChanges.current],
  });
  // Closing after part of a Save went through still reports it and refreshes the list.
  const close = () => (sentAnything() ? onSaved(result()) : onClose());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();

  useEffect(() => {
    if (txn.category_source !== 'rule') return;
    api(`/transactions/${encodeURIComponent(txn.transaction_id)}/rule`)
      .then((rule: SortingRule | null) => setSortedBy(rule?.pattern ? rule : null))
      .catch(() => setSortedBy(null));
  }, [txn.transaction_id, txn.category_source]);

  // How many other transactions a rule for this merchant would catch, and which
  // other merchants' names it would catch too.
  useEffect(() => {
    if (!who) return;
    api(`/rules/preview?${new URLSearchParams({ pattern: who })}`)
      .then((p) => {
        setOthers(Math.max(0, p.matches - p.by_hand - (txn.category_source === 'user' ? 0 : 1)));
        const examples: string[] = p.examples ?? [];
        setAlsoCatches({
          names: examples.filter((name) => name.toLowerCase() !== who.toLowerCase()),
          // The preview sends a few names and says whether it catches more.
          more: Boolean(p.more_examples),
        });
      })
      .catch(() => setOthers(null));
  }, [who, txn.category_source]);

  // One Save for the whole sheet: it sends each part you changed, in turn, then closes. If one
  // fails, the sheet stays open with the error, and Save sends only what's left.
  const path = `/transactions/${encodeURIComponent(txn.transaction_id)}`;
  const PART_NAMES = {
    category: 'The category',
    fund: 'The fund',
    tax: 'The tax tag',
    share: 'The shared part',
  } as const;
  const save = async () => {
    if (!changed && !sentAnything()) return onClose();
    setSaving(true);
    setError(null);
    let part: keyof typeof PART_NAMES = 'category';
    // Sends one part if it differs from what the server has: what Save sent last, or how it started.
    const send = async <T,>(
      name: keyof typeof PART_NAMES,
      changedFromStart: boolean,
      url: string,
      method: string,
      body: object,
    ) => {
      part = name;
      const key = JSON.stringify(body);
      const last = sent.current[name];
      if (last ? last.body === key : !changedFromStart) return;
      const res: T = await api(url, { method, body });
      if (name === 'share') sharedBefore.current ??= (res as ShareChange).before;
      const rule = (res as { rule?: RuleChange } | null)?.rule;
      if (rule) ruleChanges.current.push(rule);
      (sent.current as Record<string, { body: string; res: unknown }>)[name] = { body: key, res: res ?? true };
    };
    try {
      await send<CategorySaved>(
        'category',
        categoryChanged,
        path,
        'PATCH',
        categoryId === AUTO
          ? { category_id: null }
          : {
              category_id: Number(categoryId),
              remember: showRule && remember,
              // apply_past only when the box was shown, so an existing rule keeps its start day otherwise.
              ...(showRule && remember && others != null && others > 0 ? { apply_past: applyPast } : {}),
            },
      );
      const fund = fundId === AUTO ? AUTO : fundId ? Number(fundId) : null;
      await send<FundSaved>('fund', fundChanged, `${path}/fund`, 'PUT', {
        fund_id: fund,
        remember: rememberFund && typeof fund === 'number',
      });
      await send('tax', taxChanged, `${path}/tax`, 'PUT', { tag: taxTag === AUTO ? null : taxTag });
      if (charge && sharePick && canShare)
        await send('share', shareChanged, `${path}/share`, 'PUT', shareBody(sharePick, charge, shareWith));
      onSaved(result());
    } catch (err) {
      // Say what already saved, so a failure further on doesn't read as nothing saved.
      const saved = (Object.keys(sent.current) as (keyof typeof PART_NAMES)[]).map((k) =>
        PART_NAMES[k].replace('The', 'the'),
      );
      const message = toError(err).message;
      setError(
        saved.length ? new Error(`Saved ${saved.join(' and ')}. ${PART_NAMES[part]} didn't save: ${message}`) : err,
      );
      setSaving(false);
    }
  };

  // Rename or Hide closes the sheet, unless you've picked something not saved yet: then it
  // goes back to the picks.
  const detailsSaved = (res: DetailsSaved) => {
    setEditing(false);
    onDetailsSaved(res, changed);
  };
  const setHidden = async (hidden: boolean) => {
    try {
      detailsSaved(await api(`${path}/details`, { method: 'PATCH', body: { hidden } }));
    } catch (err) {
      setError(err);
    }
  };
  const menu = (
    <MoreMenu
      label="More for this transaction"
      items={[
        { label: 'Rename or add note', onSelect: () => setEditing(true) },
        ...(split
          ? [{ label: 'Edit split', onSelect: () => setSplitting(true) }]
          : txn.amount !== 0 && !txn.pays_back
            ? [{ label: 'Split across categories', onSelect: () => setSplitting(true) }]
            : []),
        // Hiding can be undone, so it isn't red.
        txn.hidden
          ? { label: 'Unhide', onSelect: () => setHidden(false) }
          : { label: 'Hide', onSelect: () => setHidden(true) },
      ]}
    />
  );

  const hasFunds = (funds?.funds.length ?? 0) > 0;
  // "More" opens by itself when something in it is set, so nothing you set is out of sight.
  const moreSet = Boolean(txn.fund_id || txn.tax_tag || txn.tax_tag_set);
  const autoTax = txn.tax_tag_source === 'auto' && !taxChanged;

  // Rename and Split open over the main view, which stays in the page (hidden) so what you
  // picked there, and a photo waiting on Undo, are still there when you come back.
  const main = !editing && !splitting && !owing && !owedPart;
  const box = useRef<HTMLDivElement>(null);
  useSheetTop(box, editing ? 'details' : splitting ? 'split' : owing ? 'owing' : owedPart ? 'owed' : 'main');
  const sheetTitle = splitting
    ? `${split ? 'Edit split' : 'Split'} · ${title}`
    : owing
      ? `Who owes you · ${title}`
      : owedPart
        ? `Owed by ${owedPart.owed_by}`
        : title;
  return (
    <Sheet title={sheetTitle} onClose={close} actions={main ? menu : undefined}>
      {editing && <DetailsEditor txn={txn} onSaved={detailsSaved} onCancel={() => setEditing(false)} />}
      {splitting && (
        <SplitEditor
          txn={txn}
          categories={categories}
          funds={funds}
          onCancel={() => setSplitting(false)}
          onSaved={() => onSplitSaved()}
          onRemoved={onSplitSaved}
        />
      )}
      {owing && <OwedEditor txn={txn} categories={categories} onCancel={() => setOwing(false)} onSaved={onOwedSaved} />}
      {owedPart && (
        <OwedPartDetail
          part={owedPart}
          onChanged={onOwedChanged}
          footer={
            <button type="button" className="link" onClick={() => setOwedPart(null)}>
              Back to the charge
            </button>
          }
        />
      )}
      <div className="sheet-main" ref={box} hidden={!main}>
        {txn.hidden ? (
          <div className="note warn hidden-note" role="status">
            <span>Hidden: it doesn't count anywhere.</span>
            <button type="button" className="link" onClick={() => setHidden(false)}>
              Unhide
            </button>
          </div>
        ) : null}
        <dl className="facts">
          <div>
            <dt>Amount</dt>
            <dd>
              {txn.amount < 0 ? `+${fmt(-txn.amount)}` : fmt(txn.amount)}
              {txn.pending ? <span className="pill pending">Pending</span> : null}
            </dd>
          </div>
          {isOwed && (
            <div>
              <dt>Your share</dt>
              <dd>{fmt((txn.splits ?? []).reduce((sum, s) => sum + toCents(s.counted), 0) / 100)}</dd>
            </div>
          )}
          <div>
            <dt>Date</dt>
            <dd>{dayLabel(txn.date)}</dd>
          </div>
          <div>
            <dt>Account</dt>
            <dd>
              {txn.account_name} {/* Someone else's private account says whose it is in its name. */}
              {(!txn.account_private || txn.account_person_id === myId) && (
                <WhoseTag personId={txn.account_person_id} onlyYou={Boolean(txn.only_you)} />
              )}
            </dd>
          </div>
          {txn.display_name && (
            <div>
              <dt>Bank's name</dt>
              <dd>{who}</dd>
            </div>
          )}
          {txn.name !== who && (
            <div>
              <dt>Description</dt>
              <dd>{txn.name}</dd>
            </div>
          )}
          {txn.note && (
            <div className="fact-block">
              <dt>Note</dt>
              <dd className="fact-note">{txn.note}</dd>
            </div>
          )}
        </dl>
        {split && (
          <>
            <h3 className="sheet-sub">Split across {new Set(txn.splits?.map((s) => s.category_id)).size} categories</h3>
            <SplitParts txn={txn} funds={funds} />
            <button type="button" className="secondary" onClick={() => setSplitting(true)}>
              Edit split
            </button>
          </>
        )}
        {isOwed && (
          <>
            <h3 className="sheet-sub">Owed to you</h3>
            <ul className="list tight">
              {owedParts.map((s) => (
                <li key={s.id}>
                  <button type="button" className="txn" onClick={() => setOwedPart(owedPartOf(txn, s))}>
                    <div className="txn-main">
                      <span className="txn-name">{s.owed_by}</span>
                      <span className="txn-meta muted">{owedStatus(s)}</span>
                    </div>
                    <span className="amount">{fmt(s.amount)}</span>
                    <span className="row-go" aria-hidden="true">
                      ›
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="secondary" disabled={changed || saving} onClick={() => setOwing(true)}>
              Change who owes you
            </button>
            {changed && <p className="muted small">Save your changes first.</p>}
          </>
        )}
        {txn.amount < 0 && !txn.hidden && !txn.splits?.length && (
          <PaybackSection txn={txn} onChanged={onPaysBackChanged} />
        )}
        <form
          className="form txn-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label htmlFor="txn-cat">{split ? 'Or put it all in one category' : 'Category'}</label>
          <select id="txn-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {split && (
              <option value="" disabled>
                Pick a category…
              </option>
            )}
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            {!split && !isOwed && txn.category_source === 'user' && <option value={AUTO}>{LET_THE_APP_DECIDE}</option>}
          </select>
          {txn.category_source === 'rule' &&
            !categoryChanged &&
            (!isOwed || startCategory === String(txn.category_id)) && (
              <p className="muted small">
                {sortedBy ? `Your auto-rule for “${sortedBy.pattern}” put this here.` : 'An auto-rule put this here.'}
              </p>
            )}
          {showRule && !txn.only_you && (
            <>
              <label className="check">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                {ownRule ? 'Change the rule: always put' : 'Always put'} “{who}” in {chosenCategory ?? 'this category'}
              </label>
              {remember && alsoCatches.names.length > 0 && (
                <p className="muted small check-note">
                  Also catches: {alsoCatches.names.join(', ')}
                  {alsoCatches.more ? ', …' : ''}
                </p>
              )}
              {remember && others != null && others > 0 && (
                <label className="check sub">
                  <input type="checkbox" checked={applyPast} onChange={(e) => setApplyPast(e.target.checked)} />
                  Move the {others} past one{others === 1 ? '' : 's'} too
                </label>
              )}
            </>
          )}
          <Section
            id="activity.more"
            title="Fund and tax tag"
            summary={moreSummary(txn)}
            defaultOpen={false}
            forceOpen={moreSet}
            keepMounted
            className="sheet-more"
          >
            {hasFunds && funds && (
              <div className="form">
                <label htmlFor="txn-fund">Paid from a sinking fund</label>
                {split || isOwed ? (
                  <p className="muted small">
                    {split
                      ? 'This one is split, so each part picks its own fund in Edit split.'
                      : "Your part and what you're owed each pick a fund, in ⋯ › Split across categories."}
                  </p>
                ) : (
                  <>
                    <FundSelect
                      id="txn-fund"
                      plan={funds}
                      value={fundId}
                      onChange={setFundId}
                      noneLabel="No, it's everyday spending"
                      extra={txn.fund_source === 'user' && <option value={AUTO}>{LET_THE_APP_DECIDE}</option>}
                    />
                    {txn.fund_source === 'rule' && !fundChanged && (
                      <p className="muted small">Your auto-rule picked this.</p>
                    )}
                    {fundChanged && fundId && fundId !== AUTO && !txn.only_you && (
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={rememberFund}
                          onChange={(e) => setRememberFund(e.target.checked)}
                        />
                        Always use this fund for “{who}”
                      </label>
                    )}
                  </>
                )}
              </div>
            )}
            <div className="form">
              <label htmlFor="txn-tax">Tax tag</label>
              <select id="txn-tax" value={taxTag} onChange={(e) => setTaxTag(e.target.value)}>
                <option value="none">Not tax-related</option>
                {TAX_TAG_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
                {txn.tax_tag_set && <option value={AUTO}>{LET_THE_APP_DECIDE}</option>}
              </select>
              {autoTax && <p className="muted small">The app spotted this one. It's counted in Insights › Taxes.</p>}
              {split && (
                <p className="muted small">
                  Applies to every part that doesn't have its own tax tag (set those in Edit split).
                </p>
              )}
            </div>
          </Section>
          {canShare && !othersShare && people.length > 0 && (
            <Section
              id="activity.share"
              title={`Share with ${people.length > 1 ? 'someone' : people[0].name}`}
              defaultOpen={false}
              forceOpen={isShared}
              keepMounted
              className="sheet-more"
            >
              {charge && sharePick ? (
                <ShareFields
                  charge={charge}
                  people={shareWith}
                  pick={sharePick}
                  fromPrivate={Boolean(txn.account_private) && !txn.stays_shared}
                  onChange={setSharePick}
                />
              ) : (
                <p className="muted small">
                  This was paid from an account that is everyone’s, so nobody owes anyone for it. If the account is one
                  person’s, say so in Settings › Accounts.
                </p>
              )}
            </Section>
          )}
          {isShared && people.length === 0 && (
            <p className="muted small">Couldn’t load who shares this one. Close it and try again.</p>
          )}
          <ErrorNote error={error} />
          <button className="primary" disabled={(!changed && !sentAnything()) || saving || shareError !== null}>
            {saving ? 'Saving…' : split && categoryChanged ? 'Use one category' : 'Save'}
          </button>
        </form>
        {!isOwed && txn.amount > 0 && !txn.hidden && (
          <>
            <button
              type="button"
              className="secondary owed-mark"
              disabled={changed || saving}
              onClick={() => setOwing(true)}
            >
              Someone owes me for this
            </button>
            {changed && <p className="muted small">Save your changes first.</p>}
          </>
        )}
        <Receipts txn={txn} onChanged={onChanged} onDeleted={onReceiptDeleted} />
      </div>
      {toastBar}
    </Sheet>
  );
}

// One person's part of a charge, as the owed routes send it.
const owedPartOf = (t: Txn, s: SplitPart): OwedPart => ({
  split_id: s.id,
  transaction_id: t.transaction_id,
  date: t.date,
  name: shownName(t),
  owed_by: s.owed_by ?? '',
  amount: s.amount,
  paid_back: s.paid_back,
  remaining: (toCents(s.amount) - toCents(s.paid_back)) / 100,
  closed_on: s.owed_closed_on,
});

// Where one person's part stands, under their name.
function owedStatus(s: SplitPart) {
  const remaining = (toCents(s.amount) - toCents(s.paid_back)) / 100;
  if (remaining <= 0) return 'Paid back ✓';
  const paid = s.paid_back > 0 ? `${fmt(s.paid_back)} paid back, ` : '';
  if (s.owed_closed_on) return `${paid}${fmt(remaining)} not expected any more`;
  return paid ? `${paid}${fmt(remaining)} still owed` : 'Nothing paid back yet';
}

// "Car › Maintenance · Property tax" beside the folded More section.
function moreSummary(txn: Txn) {
  const tax = TAX_TAG_OPTIONS.find((o) => o.id === txn.tax_tag)?.label;
  return [txn.fund, tax].filter(Boolean).join(' · ');
}

// Your own name for a transaction (over the bank's) and a note. Hide is in the sheet's ⋯ menu.
function DetailsEditor({
  txn,
  onSaved,
  onCancel,
}: {
  txn: Txn;
  onSaved: (res: DetailsSaved) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(txn.display_name ?? '');
  const [note, setNote] = useState(txn.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      onSaved(
        await api(`/transactions/${encodeURIComponent(txn.transaction_id)}/details`, {
          method: 'PATCH',
          body: { display_name: name.trim() || null, note: note.trim() || null },
        }),
      );
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="form details-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label htmlFor="txn-name">Name</label>
      <input
        id="txn-name"
        value={name}
        maxLength={MAX_TRANSACTION_NAME_LENGTH}
        placeholder={bankName(txn)}
        onChange={(e) => setName(e.target.value)}
      />
      <p className="muted small">Leave it blank to use the bank's name. Auto-rules still match the bank's name.</p>
      <label htmlFor="txn-note">Note</label>
      <textarea
        id="txn-note"
        rows={3}
        value={note}
        maxLength={MAX_TRANSACTION_NOTE_LENGTH}
        placeholder="Who it was for, what it was…"
        onChange={(e) => setNote(e.target.value)}
      />
      <ErrorNote error={error} />
      <button className="primary" disabled={saving}>
        Save
      </button>
      <button type="button" className="secondary" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

// Receipt photos: take one with the camera or pick from the library. They're
// shrunk on the phone, kept on your server, and only shown once you're signed in.
function Receipts({
  txn,
  onChanged,
  onDeleted,
}: {
  txn: Txn;
  onChanged?: () => void;
  /** After a delete: the photo's id, and how to show it again here if Undo puts it back. */
  onDeleted?: (id: number, putBack: () => void) => void;
}) {
  const [receipts, setReceipts] = useState<{ id: number }[] | null>(null);
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const [viewing, setViewing] = useState<{ id: number } | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const path = `/transactions/${encodeURIComponent(txn.transaction_id)}/receipts`;

  useEffect(() => {
    let live = true;
    api(path)
      .then((list) => live && setReceipts(list))
      .catch((err) => live && setError(err));
    return () => {
      live = false;
    };
  }, [path, setError]);

  // Load each photo once; free them when the sheet closes.
  useEffect(() => {
    for (const r of receipts ?? []) {
      if (urls[r.id]) continue;
      receiptObjectUrl(r.id)
        .then((url) => setUrls((u) => ({ ...u, [r.id]: url })))
        .catch(setError);
    }
  }, [receipts]); // eslint-disable-line react-hooks/exhaustive-deps
  const urlsRef = useRef(urls);
  urlsRef.current = urls;
  useEffect(() => () => Object.values(urlsRef.current).forEach((u) => URL.revokeObjectURL(u)), []);

  const add = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!files.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of files) {
        const r = await uploadReceipt(txn.transaction_id, file);
        setReceipts((list) => [...(list ?? []), r]);
      }
      onChanged?.();
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };

  // Delete is undone from the Activity screen's message bar: the server keeps the photo, out
  // of sight, for a few minutes (RECEIPT_UNDO_MINUTES) so Undo can put it back, even after the
  // sheet has closed.
  const remove = async (r: { id: number }) => {
    setError(null);
    setViewing(null);
    try {
      await api(`/receipts/${r.id}`, { method: 'DELETE' });
      setReceipts((list) => list?.filter((x) => x.id !== r.id) ?? list);
      onChanged?.();
      onDeleted?.(r.id, () => setReceipts((list) => [...(list ?? []), r].sort((x, y) => x.id - y.id)));
    } catch (err) {
      setError(err);
    }
    // The viewer, which had focus, is gone: carry on from the photo buttons.
    library.current?.closest('.receipts')?.querySelector<HTMLButtonElement>('.receipt-actions button')?.focus();
  };

  return (
    <div className="form receipts">
      <label>Receipts</label>
      {receipts && receipts.length > 0 && (
        <ul className="receipt-grid">
          {receipts.map((r, i) => (
            <li key={r.id}>
              <button
                className="receipt-thumb"
                onClick={() => setViewing(r)}
                aria-label={`Open receipt photo ${i + 1}`}
              >
                {urls[r.id] ? <img src={urls[r.id]} alt="" /> : <span className="muted small">Loading…</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {receipts?.length === 0 && !busy && (
        <p className="muted small">No photos yet. Snap the receipt so you have it for returns, warranties or taxes.</p>
      )}
      <div className="receipt-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => camera.current?.click()}>
          {busy ? 'Saving…' : '📷 Take photo'}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => library.current?.click()}>
          🖼️ Choose photo
        </button>
      </div>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={add} />
      <input ref={library} type="file" accept="image/*" multiple hidden onChange={add} />
      <ErrorNote error={error} />
      {viewing && (
        <div
          className="receipt-viewer"
          role="dialog"
          aria-modal="true"
          aria-label="Receipt photo"
          onClick={() => setViewing(null)}
        >
          <div className="receipt-viewer-top" onClick={(e) => e.stopPropagation()}>
            <button className="link danger" onClick={() => remove(viewing)}>
              Delete photo
            </button>
          </div>
          {urls[viewing.id] && <img src={urls[viewing.id]} alt="Receipt" onClick={(e) => e.stopPropagation()} />}
          <div className="receipt-viewer-bar" onClick={(e) => e.stopPropagation()}>
            <button className="primary" onClick={() => setViewing(null)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
