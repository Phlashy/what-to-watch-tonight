import { Link } from 'react-router-dom';

/** The 🔍 in page headers. Search has no bottom tab, so this is the way in. */
export default function SearchLink() {
  return (
    <Link
      to="/search"
      aria-label="Search titles"
      className="bg-slate-800 text-slate-300 hover:bg-slate-700 rounded-full w-8 h-8 flex items-center justify-center flex-shrink-0"
    >
      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
        />
      </svg>
    </Link>
  );
}
