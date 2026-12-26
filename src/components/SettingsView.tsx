import { Moon, Sun, UserRound } from 'lucide-react';

type ThemeMode = 'light' | 'dark';

interface SettingsViewProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  email: string;
  role: string;
}

export function SettingsView({ theme, onThemeChange, email, role }: SettingsViewProps) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E]">
          Settings
        </h1>
      </div>

      <section className="max-w-2xl rounded-2xl border border-[#E5DDD0] bg-white p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[#1A241E]">Appearance</h2>
          <p className="mt-1 text-sm text-[#5A665F]">Choose how the Admin App looks.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            aria-pressed={theme === 'light'}
            onClick={() => onThemeChange('light')}
            className={`min-h-24 rounded-xl border p-4 flex flex-col items-center justify-center gap-2 transition-colors ${
              theme === 'light'
                ? 'border-[#1B4332] bg-[#E8F0EC] text-[#1B4332]'
                : 'border-[#E5DDD0] bg-[#FAF7F2] text-[#5A665F]'
            }`}
          >
            <Sun className="w-5 h-5" />
            <span className="text-sm font-semibold">Light mode</span>
          </button>
          <button
            type="button"
            aria-pressed={theme === 'dark'}
            onClick={() => onThemeChange('dark')}
            className={`min-h-24 rounded-xl border p-4 flex flex-col items-center justify-center gap-2 transition-colors ${
              theme === 'dark'
                ? 'border-[#1B4332] bg-[#E8F0EC] text-[#1B4332]'
                : 'border-[#E5DDD0] bg-[#FAF7F2] text-[#5A665F]'
            }`}
          >
            <Moon className="w-5 h-5" />
            <span className="text-sm font-semibold">Dark mode</span>
          </button>
        </div>
      </section>

      <section className="max-w-2xl rounded-2xl border border-[#E5DDD0] bg-white p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2">
          <UserRound className="w-5 h-5 text-[#1B4332]" />
          <h2 className="text-base font-semibold text-[#1A241E]">Admin account</h2>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-sm">
          <span className="text-[#5A665F]">Signed in as</span>
          <span className="font-medium text-[#1A241E] break-all">{email}</span>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-sm">
          <span className="text-[#5A665F]">Access role</span>
          <span className="font-medium text-[#1A241E] capitalize">{role.replace('_', ' ')}</span>
        </div>
      </section>
    </div>
  );
}
