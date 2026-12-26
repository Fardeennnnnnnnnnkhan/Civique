-- Accounts made by an admin start with a temporary password that must be changed at the first sign-in.
ALTER TABLE "users" ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "temporary_password_expires_at" TIMESTAMP(3);

-- What an admin switched on or off for a role. A role with no row here has its usual rights.
CREATE TABLE "role_rights" (
  "role" "UserRole" NOT NULL,
  "right_key" VARCHAR(60) NOT NULL,
  "allowed" BOOLEAN NOT NULL,
  "updated_by" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("role", "right_key")
);
