module.exports = {
  extends: "./vendor/house-style/.dependency-cruiser.cjs",
  forbidden: [
    {
      name: "domain-not-to-features",
      severity: "error",
      comment:
        "The API's domain modules (auth, db, grants, mail, oidc, tokens) and its shared layers sit under the features: a feature imports them freely, and they never import a feature.",
      from: {
        path: "^api/src/((auth|db|grants|mail|oidc|tokens|lib|plugins|testing)/|(audit|config)\\.ts$)",
      },
      to: { path: "^api/src/features/" },
    },
  ],
};
