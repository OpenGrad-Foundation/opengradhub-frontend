import common from "./common.json";
import shell from "./shell.json";
import dashboard from "./dashboard.json";
import courses from "./courses.json";
import courseAdmin from "./course-admin.json";
import quiz from "./quiz.json";
import questionBank from "./question-bank.json";
import quizBuilder from "./quiz-builder.json";
import learning from "./learning.json";
import attendanceReports from "./attendance-reports.json";
import people from "./people.json";
import users from "./users.json";
import org from "./org.json";
import trackerGrid from "./tracker-grid.json";
import tracker from "./tracker.json";
import errors from "./errors.json";
import type { Messages } from "../../core";

const messages: Messages = {
  ...common,
  ...shell,
  ...dashboard,
  ...courses,
  ...courseAdmin,
  ...quiz,
  ...questionBank,
  ...quizBuilder,
  ...learning,
  ...attendanceReports,
  ...people,
  ...users,
  ...org,
  ...trackerGrid,
  ...tracker,
  ...errors,
};

export default messages;
