"use client";

/**
 * Attendance — permission-switched.
 *
 *  staff   (attendance.view)     Records | School confirmations | Registers
 *  student (attendance.view_own) their own attendance
 *
 * "Records" is first and default because it is the answer to the question the
 * module exists for: was this student present? The other two tabs are the ways
 * data gets IN — a whole-school confirmation, and a paper register.
 */
import { usePermissions } from "@/hooks/use-permission";
import { useT } from "@/lib/i18n";
import { PERM } from "@/lib/permissions";
import { Tabs } from "../_components/Tabs";
import { RecordsTab } from "./_components/RecordsTab";
import { SchoolConfirmationsTab } from "./_components/SchoolConfirmationsTab";
import { RegistersTab } from "./_components/RegistersTab";
import { StudentView } from "./_components/StudentView";

export default function AttendancePage() {
  const t = useT();
  const { has, isLoading } = usePermissions();

  if (isLoading) {
    return <div className="p-6 text-slate-500">{t("Loading…")}</div>;
  }

  const staff = has(PERM.attendance.view);
  const studentOnly = !staff && has(PERM.attendance.view_own);

  if (!staff && !studentOnly) {
    return (
      <div className="p-6">
        <p className="text-slate-600">{t("You don't have access to Attendance.")}</p>
      </div>
    );
  }

  if (studentOnly) {
    return (
      <div className="p-4 sm:p-6 max-w-2xl mx-auto">
        <h1
          className="text-2xl font-bold text-[var(--dark-teal)] mb-4"
          style={{ fontFamily: "var(--font-heading)" }}
        >
          {t("My Attendance")}
        </h1>
        <StudentView />
      </div>
    );
  }

  const canManage = has(PERM.attendance.manage);
  const canViewStudents = has(PERM.students.view);
  const canViewClasses = has(PERM.live_classes.view);
  const canChooseSchools = has(PERM.schools.view) || has(PERM.user_management.create);

  return (
    <div className="p-4 sm:p-6">
      <h1
        className="text-2xl font-bold text-[var(--dark-teal)]"
        style={{ fontFamily: "var(--font-heading)" }}
      >
        {t("Attendance")}
      </h1>

      <div className="mt-4">
        <Tabs
          ariaLabel={t("Attendance tabs")}
          tabs={[
            { key: "records", label: t("Records"), panel: canViewStudents ? <RecordsTab /> : <p>{t("View Students permission is required to read attendance records.")}</p> },
            { key: "confirmations", label: t("School confirmations"), panel: canViewClasses ? <SchoolConfirmationsTab canManage={canManage} /> : <p>{t("View Live Classes permission is required to open school confirmations.")}</p> },
            { key: "registers", label: t("Registers"), panel: !canViewStudents ? <p>{t("View Students permission is required to use registers.")}</p> : canManage && !canChooseSchools ? <p>{t("View Schools permission is required to choose a register school.")}</p> : <RegistersTab canManage={canManage} /> },
          ]}
        />
      </div>
    </div>
  );
}
