import type { IconType } from 'react-icons';

export const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(' ');

export function Icon({ as: Glyph, small }: { as: IconType; small?: boolean }) {
  return <Glyph aria-hidden="true" className={cx('cq-ic', small && 'cq-ic-sm')} />;
}
