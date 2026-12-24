import type { Navigate } from '../App.tsx';
import { Header } from '../components/Header.tsx';
import BillCalendar from './BillCalendar.tsx';
import Paychecks from './Paychecks.tsx';

// The month calendar, or what each paycheck covers (by=paycheck). month=<YYYY-MM> is the calendar's month.
export default function Bills({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  const byPaycheck = params.get('by') === 'paycheck';
  return (
    <>
      <Header title="Bills" />
      <div className="segmented wide by-paycheck" role="group" aria-label="Show bills">
        <button aria-pressed={!byPaycheck} className={byPaycheck ? '' : 'on'} onClick={() => navigate('bills')}>
          Calendar
        </button>
        <button
          aria-pressed={byPaycheck}
          className={byPaycheck ? 'on' : ''}
          onClick={() => navigate('bills', { by: 'paycheck' })}
        >
          By paycheck
        </button>
      </div>
      {byPaycheck ? <Paychecks /> : <BillCalendar params={params} />}
    </>
  );
}
