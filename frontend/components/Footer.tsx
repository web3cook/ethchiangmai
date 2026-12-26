import Link from "next/link";
import { MONEY_NOTE } from "@/lib/network";

export default function Footer() {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <div className="footer-mark">&gt;_</div>
          {MONEY_NOTE}
        </div>
        <div className="spacer" />
        <Link href="/about" className="footer-link">
          how it works
        </Link>
      </div>
    </footer>
  );
}
