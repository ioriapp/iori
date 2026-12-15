export function thirdPartyLicenses(profile: "client" | "web"): {
  name: string;
  apply: "build";
  generateBundle(): Promise<void>;
};
