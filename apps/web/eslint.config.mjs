import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Pages use components/ui and design tokens. Pages that still await their module are listed below;
    // remove a page from the list when it is rebuilt. Sign-in and sign-up are locked and stay listed.
    files: ["app/**/*.tsx", "components/**/*.tsx"],
    ignores: [
      "components/ui/**",
      "components/CiviqueLogo.tsx",
      "components/civique/*Modal.tsx",
      "app/{signin,signup,login,forgot-password,reset-password,accept-invitation}/**",
      "app/{accountability,civic-health,map,profile,report,socio}/**",
      "app/admin/{analytics,assets,duplicates,geography,integrations,moderation,people,predictions,priority,reports,roles,tenants}/**",
      "app/admin/incidents/[[]id[]]/**",
      "app/components/{CitizenHeader,OperationsModal}.tsx",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "Literal[value=/#[0-9a-fA-F]{6}\\b/]", message: "Use a design token, not a fixed colour." },
        { selector: "TemplateElement[value.raw=/#[0-9a-fA-F]{6}\\b/]", message: "Use a design token, not a fixed colour." },
        { selector: "JSXOpeningElement[name.name='button']:not(:has(JSXAttribute[name.name='className'] Literal[value=/cq-(rowtitle|listrow|topsearch|avatarbtn)/]))", message: "Use Button or IconButton from components/ui." },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
