import './globals.css';

export const metadata = {
  title: 'BC1 — BetterCity EV Charging Model',
  description: 'Financial modeling platform for EV charging infrastructure',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="bg-bc-bg text-bc-text font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
