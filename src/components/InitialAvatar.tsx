interface InitialAvatarProps {
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const AVATAR_PALETTE: Array<{ bg: string; text: string }> = [
  { bg: 'bg-[#006666]', text: 'text-white' },
  { bg: 'bg-[#0E7490]', text: 'text-white' },
  { bg: 'bg-[#15803D]', text: 'text-white' },
  { bg: 'bg-[#B45309]', text: 'text-white' },
  { bg: 'bg-[#6D28D9]', text: 'text-white' },
  { bg: 'bg-[#BE123C]', text: 'text-white' },
  { bg: 'bg-[#1D4ED8]', text: 'text-white' },
  { bg: 'bg-[#0F766E]', text: 'text-white' },
];

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
  xs: 'w-7 h-7 text-label-sm',
  sm: 'w-8 h-8 text-label-lg',
  md: 'w-10 h-10 text-title-md',
  lg: 'w-14 h-14 text-headline-md',
};

function computeDeterministicIndex(seed: string): number {
  const clean = seed.trim().toLowerCase();
  if (!clean) return 0;
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return hash % AVATAR_PALETTE.length;
}

export function getInitialFromName(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'U';
  return clean.charAt(0).toUpperCase();
}

export function InitialAvatar({ name, size = 'sm', className = '' }: InitialAvatarProps) {
  const initial = getInitialFromName(name);
  const palette = AVATAR_PALETTE[computeDeterministicIndex(name || initial)];

  return (
    <span
      role="img"
      aria-label={`Avatar de ${name || 'usuario'}`}
      className={`inline-flex items-center justify-center rounded-full font-headline font-bold select-none shrink-0 ${SIZE_CLASSES[size]} ${palette.bg} ${palette.text} ${className}`}
    >
      {initial}
    </span>
  );
}
