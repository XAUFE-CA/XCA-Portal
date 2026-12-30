package config

func loadOIDC(c *Config, lookup func(string) (string, bool)) error {
	const name = "OIDC_KEY_ENCRYPTION_KEY"
	c.OIDCIssuer = value(lookup, "OIDC_ISSUER", "")
	if c.OIDCIssuer == "" && value(lookup, name, "") == "" {
		return nil
	}
	if c.OIDCIssuer != c.PublicOrigin || !validAuthOrigin(c.OIDCIssuer) {
		return invalid("OIDC_ISSUER")
	}
	var err error
	c.OIDCKey, err = c.encryptionKey(value(lookup, name, ""), name)
	return err
}
