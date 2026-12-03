import { Link } from "react-router";
import { useTranslation } from "@/site/i18n";

/** 404 page (also used for unknown subpages). Mentions /llms.txt for assistants. */
export default function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center px-6 py-20 text-center">
      {/* Big decorative gradient 404 */}
      <div aria-hidden="true" className="mb-4 bg-gradient-to-br from-brand to-brand-2 bg-clip-text text-8xl font-extrabold tracking-tight text-transparent">
        404
      </div>
      <h1 className="mb-2 text-2xl font-semibold text-fg">{t("xrpcode.robot.notFound")}</h1>
      <p className="mb-6 text-muted">{t("xrpcode.robot.notFoundText")}</p>
      <Link to="/" className="btn btn-primary">
        {t("xrpcode.robot.goHome")}
      </Link>
    </div>
  );
}
