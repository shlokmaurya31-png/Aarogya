"use client";
import { useClinicT } from "@/lib/clinic/i18n";
import { Btn } from "./ui";

export function PrintButton() {
  const { t } = useClinicT();
  return <Btn onClick={() => window.print()} data-testid="print-sheet">{t("check.sheet")}</Btn>;
}
