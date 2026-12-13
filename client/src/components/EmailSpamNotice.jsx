import React from "react";
import { MailWarning } from "lucide-react";

// Le email partono da un mittente Gmail/Google, non da un dominio
// ufficiale Matty47ghigo Studios: alcuni provider le mettono in Spam o
// Promozioni. Avviso mostrato a checkout, successo ordine e newsletter.
export const EMAIL_SPAM_NOTICE =
  "Le nostre email (ordini, ricevute e newsletter) partono da un mittente Gmail/Google, non da un dominio ufficiale: potrebbero finire in Spam o Promozioni. Controlla sempre anche quelle cartelle e, se trovi una nostra email lì, segna «Non è spam» così le prossime arriveranno in posta in arrivo.";

export default function EmailSpamNotice({ style }) {
  return (
    <div
      role="note"
      style={{
        display: "flex",
        gap: "0.6rem",
        alignItems: "flex-start",
        padding: "0.85rem 1rem",
        borderRadius: "0.9rem",
        background: "rgba(245,158,11,0.1)",
        border: "1px solid rgba(245,158,11,0.55)",
        color: "#fbbf24",
        fontSize: "0.85rem",
        lineHeight: 1.55,
        textAlign: "left",
        ...style,
      }}
    >
      <MailWarning size={18} style={{ flexShrink: 0, marginTop: 2 }} />
      <span>
        <strong>Controlla Spam e Promozioni:</strong> {EMAIL_SPAM_NOTICE}
      </span>
    </div>
  );
}
