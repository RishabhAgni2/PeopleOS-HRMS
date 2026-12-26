CREATE TYPE "SurveyStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'CLOSED');
CREATE TYPE "SurveyQuestionType" AS ENUM ('TEXT', 'RATING', 'SINGLE_CHOICE');

CREATE TABLE "EmployeeSurvey" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "description" VARCHAR(1200),
  "status" "SurveyStatus" NOT NULL DEFAULT 'DRAFT',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeSurvey_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeSurvey_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeeSurvey_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "SurveyQuestion" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "surveyId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "prompt" VARCHAR(1200) NOT NULL,
  "type" "SurveyQuestionType" NOT NULL,
  "required" BOOLEAN NOT NULL DEFAULT TRUE,
  "options" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SurveyQuestion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SurveyQuestion_position_check" CHECK ("position" > 0),
  CONSTRAINT "SurveyQuestion_options_check" CHECK (
    ("type" = 'SINGLE_CHOICE' AND "options" IS NOT NULL AND jsonb_typeof("options") = 'array')
    OR ("type" <> 'SINGLE_CHOICE' AND "options" IS NULL)
  ),
  CONSTRAINT "SurveyQuestion_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SurveyQuestion_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "EmployeeSurvey"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "SurveyResponse" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "surveyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SurveyResponse_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SurveyResponse_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SurveyResponse_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "EmployeeSurvey"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SurveyResponse_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "SurveyAnswer" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "responseId" TEXT NOT NULL,
  "questionId" TEXT NOT NULL,
  "value" VARCHAR(1000) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SurveyAnswer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SurveyAnswer_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SurveyAnswer_responseId_fkey" FOREIGN KEY ("responseId") REFERENCES "SurveyResponse"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SurveyAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "SurveyQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SurveyQuestion_surveyId_position_key" ON "SurveyQuestion"("surveyId", "position");
CREATE INDEX "EmployeeSurvey_companyId_status_updatedAt_id_idx" ON "EmployeeSurvey"("companyId", "status", "updatedAt", "id");
CREATE INDEX "SurveyQuestion_companyId_surveyId_position_idx" ON "SurveyQuestion"("companyId", "surveyId", "position");
CREATE UNIQUE INDEX "SurveyResponse_surveyId_employeeId_key" ON "SurveyResponse"("surveyId", "employeeId");
CREATE INDEX "SurveyResponse_companyId_employeeId_submittedAt_idx" ON "SurveyResponse"("companyId", "employeeId", "submittedAt");
CREATE INDEX "SurveyResponse_companyId_surveyId_submittedAt_idx" ON "SurveyResponse"("companyId", "surveyId", "submittedAt");
CREATE UNIQUE INDEX "SurveyAnswer_responseId_questionId_key" ON "SurveyAnswer"("responseId", "questionId");
CREATE INDEX "SurveyAnswer_companyId_questionId_idx" ON "SurveyAnswer"("companyId", "questionId");

CREATE FUNCTION "validate_employee_survey_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Membership" WHERE "companyId" = NEW."companyId" AND "userId" = NEW."createdByUserId"
  ) THEN
    RAISE EXCEPTION 'Survey creator must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "EmployeeSurvey_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "createdByUserId" ON "EmployeeSurvey"
  FOR EACH ROW EXECUTE FUNCTION "validate_employee_survey_scope"();

CREATE FUNCTION "validate_survey_question_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "EmployeeSurvey" WHERE "id" = NEW."surveyId" AND "companyId" = NEW."companyId"
  ) THEN
    RAISE EXCEPTION 'Survey question must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SurveyQuestion_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "surveyId" ON "SurveyQuestion"
  FOR EACH ROW EXECUTE FUNCTION "validate_survey_question_scope"();

CREATE FUNCTION "validate_survey_response_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "EmployeeSurvey" WHERE "id" = NEW."surveyId" AND "companyId" = NEW."companyId"
  ) OR NOT EXISTS (
    SELECT 1 FROM "Employee" WHERE "id" = NEW."employeeId" AND "companyId" = NEW."companyId"
  ) THEN
    RAISE EXCEPTION 'Survey and employee must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SurveyResponse_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "surveyId", "employeeId" ON "SurveyResponse"
  FOR EACH ROW EXECUTE FUNCTION "validate_survey_response_scope"();

CREATE FUNCTION "validate_survey_answer_scope"() RETURNS TRIGGER AS $$
DECLARE
  response_survey_id TEXT;
BEGIN
  SELECT "surveyId" INTO response_survey_id FROM "SurveyResponse"
    WHERE "id" = NEW."responseId" AND "companyId" = NEW."companyId";
  IF response_survey_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM "SurveyQuestion"
      WHERE "id" = NEW."questionId" AND "companyId" = NEW."companyId" AND "surveyId" = response_survey_id
  ) THEN
    RAISE EXCEPTION 'Survey answer question and response must belong to the same company survey';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SurveyAnswer_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "responseId", "questionId" ON "SurveyAnswer"
  FOR EACH ROW EXECUTE FUNCTION "validate_survey_answer_scope"();
