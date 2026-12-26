package config

import (
	"net"
	"net/url"
	"strings"
)

func loadOIDC(c *Config, lookup func(string) (string, bool)) error {
	const name = "OIDC_KEY_ENCRYPTION_KEY"
	c.OIDCIssuer = value(lookup, "OIDC_ISSUER", "")
	if c.OIDCIssuer == "" && value(lookup, name, "") == "" {
		return nil
	}
	if c.OIDCIssuer != c.PublicOrigin {
		return invalid("OIDC_ISSUER")
	}
	u, err := url.Parse(c.OIDCIssuer)
	if err != nil || u.String() != c.OIDCIssuer || strings.ToLower(u.Host) != u.Host || strings.HasSuffix(u.Host, ":") ||
		(u.Scheme == "http" && (u.Port() == "80" || (u.Hostname() != "localhost" && !net.ParseIP(u.Hostname()).IsLoopback()))) ||
		(u.Scheme == "https" && u.Port() == "443") {
		return invalid("OIDC_ISSUER")
	}
	c.OIDCKey, err = c.encryptionKey(value(lookup, name, ""), name)
	return err
}
