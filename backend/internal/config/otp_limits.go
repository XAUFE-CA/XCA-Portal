package config

import "strconv"

type OTPLimits struct {
	PerIP, PerEmail, DailyBudget int
}

func (c Config) EmailLimits() OTPLimits {
	limits := c.OTPLimits
	if limits.PerIP == 0 {
		limits.PerIP = 30
	}
	if limits.PerEmail == 0 {
		limits.PerEmail = 3
	}
	if limits.DailyBudget == 0 {
		limits.DailyBudget = 100
	}
	return limits
}

// loadOTPLimits bounds each counter and retains conservative defaults.
// loadOTPLimits 限制计数器配置范围，并保留保守的默认值。
func loadOTPLimits(c *Config, lookup func(string) (string, bool)) error {
	c.OTPLimits = c.EmailLimits()
	for _, item := range []struct {
		name string
		dest *int
		max  int
	}{
		{"OTP_LIMIT_PER_IP", &c.OTPLimits.PerIP, 1000},
		{"OTP_LIMIT_PER_EMAIL", &c.OTPLimits.PerEmail, 20},
		{"OTP_DAILY_MAIL_BUDGET", &c.OTPLimits.DailyBudget, 10000},
	} {
		raw, ok := lookup(item.name)
		if !ok {
			continue
		}
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > item.max || strconv.Itoa(n) != raw {
			return invalid(item.name)
		}
		*item.dest = n
	}
	return nil
}
