import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "原創分發台",
  description: "個人原創視頻多平台分發系統",
};

const navigation = [
  { href: "/", label: "總覽", icon: "⌂" },
  { href: "/library", label: "原創素材", icon: "◫" },
  { href: "/tasks", label: "發布任務", icon: "↗" },
  { href: "/accounts", label: "平台帳號", icon: "◎" },
  { href: "/audit", label: "審計記錄", icon: "≡" },
];

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-Hant">
      <body>
        <div className="app-shell">
          <aside className="sidebar">
            <div className="brand">
              <div className="brand-mark">原</div>
              <div><strong>原創分發台</strong><span>Original Studio</span></div>
            </div>
            <nav>
              {navigation.map((item) => (
                <Link href={item.href} key={item.href} className="nav-link">
                  <span>{item.icon}</span>{item.label}
                </Link>
              ))}
            </nav>
            <div className="sidebar-note">
              <span className="pulse" />
              <div><strong>本地試用模式</strong><small>只分發本人原創作品</small></div>
            </div>
          </aside>
          <main className="main-content">
            <header className="topbar">
              <div><span className="eyebrow">個人創作工作流</span></div>
              <div className="identity"><span>本機管理員</span><div className="avatar">我</div></div>
            </header>
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}

