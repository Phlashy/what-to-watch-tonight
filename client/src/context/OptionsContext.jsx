import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { usePerson } from './PersonContext';
import { useConfirm } from '../components/ConfirmDialog';

const OptionsContext = createContext(null);

const sendJson = (method, path, body) =>
  api(`/api/options${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });

/**
 * Lets any page put a title on tonight's Options board (see OptionsButton). Holds
 * just enough of the live board to know what's on it: loaded once per page change,
 * and again around every change, because another phone may have moved things on.
 */
export function OptionsProvider({ children }) {
  const { currentPerson } = usePerson();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [board, setBoard] = useState(null);
  const [busy, setBusy] = useState([]); // title ids being added or removed
  const [toast, setToast] = useState(null);
  const lastChange = useRef(Promise.resolve()); // changes run one at a time
  const loads = useRef(0);

  const refresh = useCallback(async () => {
    const load = ++loads.current;
    const res = await api('/api/options/current/titles');
    const data = await res.json();
    if (load === loads.current) setBoard(data.board); // ignore an overtaken answer
    return data.board;
  }, []);

  useEffect(() => {
    lastChange.current.then(refresh).catch(() => {}); // the buttons just stay as they were
  }, [pathname, refresh]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const isOn = (titleId) => !!board?.titles.some((t) => t.title_id === titleId);

  async function add(titleId) {
    let live = await refresh();
    const startingNew = !live;
    if (startingNew) {
      const res = await sendJson('POST', '', {
        created_by: currentPerson || null,
        participants: currentPerson ? [currentPerson] : [],
      });
      live = { id: (await res.json()).board.id };
    }
    await sendJson('POST', `/${live.id}/candidates`, {
      title_id: titleId,
      source: 'browse',
      added_by: currentPerson || null,
    }).catch((e) => {
      if (e.status !== 409) throw e; // already on the board is what was asked for
    });
    // So its card can show where it's streaming. Never holds up the add.
    api(`/api/tmdb/watch-providers/${titleId}`).catch(() => {});
    const count = (await refresh())?.titles.length;
    setToast(startingNew ? 'Started a new Options board' : `Added to Options · ${count} there now`);
  }

  async function remove(titleId) {
    const live = await refresh();
    const option = live?.titles.find((t) => t.title_id === titleId);
    if (!option) return;
    const isPick = live.decided_title_id === titleId;
    if (isPick || option.votes > 0) {
      const ok = await confirm({
        title: 'Take it off Options?',
        message: isPick ? "It's tonight's pick." : 'Its votes will be lost.',
        confirmLabel: 'Take it off',
        destructive: true,
      });
      if (!ok) return;
    }
    await sendJson('DELETE', `/${live.id}/candidates/${option.candidate_id}`);
    await refresh();
    setToast('Taken off Options');
  }

  function toggle(titleId) {
    if (busy.includes(titleId)) return;
    const change = isOn(titleId) ? remove : add;
    setBusy((ids) => [...ids, titleId]);
    lastChange.current = lastChange.current
      .then(() => change(titleId))
      .catch((e) =>
        confirm({
          title: "That didn't work",
          message: e.message || 'Something went wrong.',
          cancelLabel: null,
          confirmLabel: 'OK',
        })
      )
      .finally(() => setBusy((ids) => ids.filter((id) => id !== titleId)));
  }

  return (
    <OptionsContext.Provider value={{ isOn, isBusy: (id) => busy.includes(id), toggle }}>
      {children}
      {toast && (
        <div
          role="status"
          className="fixed left-4 right-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[55] mx-auto max-w-sm bg-slate-700 text-slate-100 rounded-xl shadow-xl pl-4 pr-2 py-2 flex items-center justify-between gap-3 text-sm"
        >
          <span>{toast}</span>
          <button
            onClick={() => {
              setToast(null);
              navigate('/options');
            }}
            className="text-amber-400 hover:text-amber-300 font-semibold px-2 py-1"
          >
            View
          </button>
        </div>
      )}
    </OptionsContext.Provider>
  );
}

export function useOptions() {
  return useContext(OptionsContext);
}
