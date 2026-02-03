'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export default function Nav({ active }) {
  const pathname = usePathname();
  
  const links = [
    { href: '/', label: 'Projects', id: 'projects' },
    { href: '/funds', label: 'Funds', id: 'funds' },
  ];

  return (
    <nav className="bg-white/80 backdrop-blur-xl border-b border-bc-borderLight sticky top-0 z-40">
      <div className="max-w-6xl mx-auto px-8 flex items-center justify-between h-14">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2">
            <span className="text-lg font-bold tracking-tight">⚡ BC1</span>
          </Link>
          <div className="flex gap-1">
            {links.map(link => (
              <Link
                key={link.id}
                href={link.href}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  active === link.id || pathname === link.href
                    ? 'bg-bc-blueSoft text-bc-blue'
                    : 'text-bc-t3 hover:text-bc-text hover:bg-bc-bg'
                }`}
              >
                {link.label}
              </Link>
            ))}
          </div>
        </div>
        <div className="text-xs text-bc-t4">
          BetterCity One
        </div>
      </div>
    </nav>
  );
}
