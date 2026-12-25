/** Small logos for the streaming services a title is on (see lib/providers.js). */
export default function ProviderIcons({ providers }) {
  if (!providers.length) return null;
  return (
    <div className="flex gap-1 items-center">
      {providers.map((p) => (
        <img
          key={p.provider_id}
          src={`https://image.tmdb.org/t/p/w45${p.logo_path}`}
          alt={p.provider_name}
          title={p.provider_name}
          className="w-4 h-4 rounded-sm"
          loading="lazy"
        />
      ))}
    </div>
  );
}
