// Package publicname limits personal names in content served outside the association.
// publicname 包限制对外展示的内容中出现的姓名。
package publicname

import (
	"net/url"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Mask keeps at most a surname, never a complete name or handle.
// Mask 最多保留姓氏，不返回完整姓名或用户名。
func Mask(name string) string {
	name = strings.TrimSpace(name)
	first, size := utf8.DecodeRuneInString(name)
	if !unicode.Is(unicode.Han, first) || size == len(name) {
		return "**"
	}
	_, second := utf8.DecodeRuneInString(name[size:])
	if size+second < len(name) {
		switch name[:size+second] {
		case "欧阳", "司马", "上官", "诸葛", "东方", "皇甫", "慕容", "夏侯", "公孙", "令狐",
			"司徒", "司空", "尉迟", "宇文", "长孙", "南宫", "端木", "独孤", "西门", "轩辕",
			"闻人", "太史", "公冶", "公羊", "澹台", "宗政", "濮阳", "淳于", "单于", "赫连",
			"仲孙", "巫马", "东郭", "梁丘", "左丘", "东门", "万俟", "百里", "鲜于", "闾丘":
			size += second
		}
	}
	return name[:size] + "**"
}

// Text holds only response fields, never the stored document or an editor's draft.
// Text 只引用响应中的字段，不改动原文或编辑草稿。
type Text struct {
	Plain    []*string
	Markdown []*string
	Links    []*string
}

func decoded(raw string) string {
	if strings.Contains(raw, "%") {
		if value, err := url.PathUnescape(raw); err == nil && utf8.ValidString(value) && !strings.ContainsRune(value, 0) {
			return value
		}
	}
	return raw
}

// URL syntax and common host names are not personal names. Inspect paths, query strings,
// fragments and internationalized hosts, including percent-encoded text.
// 不将协议和常用域名当作姓名。检查路径、参数、片段和国际化域名，包括百分号编码。
func linkText(raw string) string {
	if _, target, ok := strings.Cut(raw, "://"); ok {
		end := strings.IndexAny(target, "/?#")
		if end == -1 {
			end = len(target)
		}
		if utf8.RuneCountInString(target[:end]) == end {
			return target[end:]
		}
		return target
	}
	return raw
}

var markdownLink = regexp.MustCompile(`(?i)https?://[^\s<>()\[\]]+`)

// Sample lets the database return only names that occur on this page.
// Sample 供数据库筛选，仅返回当前页中出现过的姓名。
func (t *Text) Sample() string {
	var text strings.Builder
	for _, fields := range [][]*string{t.Plain, t.Markdown, t.Links} {
		for _, field := range fields {
			text.WriteString(*field)
			text.WriteByte('\n')
		}
	}
	appendDecoded := func(raw string) {
		if value := decoded(raw); value != raw {
			text.WriteString(value)
			text.WriteByte('\n')
		}
	}
	for _, link := range t.Links {
		appendDecoded(*link)
	}
	for _, field := range t.Markdown {
		if strings.Contains(*field, "%") {
			for _, raw := range markdownLink.FindAllString(*field, -1) {
				appendDecoded(raw)
			}
		}
	}
	return text.String()
}

// Redact takes longest matches first. Drop sensitive links rather than rewriting their destinations.
// Redact 按姓名从长到短替换。含姓名的链接不展示，不把它改指到其他地址。
func (t *Text) Redact(names []string) {
	if len(names) == 0 {
		return
	}
	pairs := make([]string, 0, 2*len(names))
	for _, name := range names {
		pairs = append(pairs, name, Mask(name))
	}
	plain := strings.NewReplacer(pairs...)
	for _, field := range t.Plain {
		*field = plain.Replace(*field)
	}
	filterLink := func(raw string) string {
		target := linkText(raw)
		value := decoded(target)
		if plain.Replace(value) != value || value != target && plain.Replace(target) != target {
			return ""
		}
		return raw
	}
	for _, link := range t.Links {
		*link = filterLink(*link)
	}
	if len(t.Markdown) == 0 {
		return
	}
	// ASCII asterisks would change Markdown emphasis.
	// 全角星号不会改变 Markdown 强调语法。
	for i := 1; i < len(pairs); i += 2 {
		pairs[i] = strings.ReplaceAll(pairs[i], "**", "＊＊")
	}
	markdown := strings.NewReplacer(pairs...)
	for _, field := range t.Markdown {
		*field = markdown.Replace(markdownLink.ReplaceAllStringFunc(*field, filterLink))
	}
}
