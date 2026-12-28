import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWA';

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="sticky top-0 z-50 flex items-center justify-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900"
    >
      <WifiOff className="h-4 w-4 shrink-0" />
      <span>You are offline. Showing cached data until your connection returns.</span>
    </div>
  );
}
