import { useOptions } from '../context/OptionsContext';

const BOX =
  'M5 8h14M5 8a2 2 0 01-2-2V5a2 2 0 012-2h14a2 2 0 012 2v1a2 2 0 01-2 2M5 8l-.5 10a2 2 0 002 2h11a2 2 0 002-2L19 8';
const INSIDE = { tab: 'M9 12h6', add: 'M9 14h6M12 11v6', on: 'M9 14l2 2 4-4' };

/** The Options tab's box. With a + (add to the board) or a ✓ (already on it). */
export function OptionsIcon({ inside = 'tab', className = '' }) {
  return (
    <svg
      className={className}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d={`${BOX}${INSIDE[inside]}`} />
    </svg>
  );
}

/**
 * Put a title on tonight's Options board, or take it off. An icon for the edge of a
 * card (render it outside the card's link), or `wide` with words for a title's page.
 */
export default function OptionsButton({ titleId, name, wide = false }) {
  const { isOn, isBusy, toggle } = useOptions();
  const on = isOn(titleId);
  const icon = <OptionsIcon inside={on ? 'on' : 'add'} className="w-5 h-5" />;
  const common = {
    onClick: () => toggle(titleId),
    disabled: isBusy(titleId),
    'aria-pressed': on,
  };

  if (wide)
    return (
      <button
        {...common}
        className={`w-full text-sm font-semibold py-2.5 rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50 ${on ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/50' : 'bg-amber-500 hover:bg-amber-400 text-black'}`}
      >
        {icon}
        {on ? "On tonight's Options" : "Add to tonight's Options"}
      </button>
    );

  return (
    <button
      {...common}
      aria-label={on ? `Take ${name} off Options` : `Add ${name} to Options`}
      title={on ? 'On tonight’s Options' : 'Add to Options'}
      className={`w-8 h-8 flex items-center justify-center rounded-full transition-colors disabled:opacity-40 ${on ? 'text-amber-400 bg-amber-500/15' : 'text-slate-400 hover:text-slate-200'}`}
    >
      {icon}
    </button>
  );
}
