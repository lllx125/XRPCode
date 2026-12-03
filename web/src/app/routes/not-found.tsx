import { Link } from "react-router";
import { useTranslation } from "@/site/i18n";

/** 404 page (also used for unknown subpages). Mentions /llms.txt for assistants. */
export default function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-xl p-8">
      <h1 className="mb-2 text-2xl font-semibold">{t("xrpcode.robot.notFound")}</h1>
      <p className="mb-4">{t("xrpcode.robot.notFoundText")}</p>
      <Link to="/" className="underline">
        {t("xrpcode.robot.goHome")}
      </Link>
    </div>
  );
}
