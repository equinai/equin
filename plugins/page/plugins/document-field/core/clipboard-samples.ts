// The HTML other apps put on the clipboard, for the tests of a paste. Written
// by hand from the shapes those apps are known to write, with made-up text:
// none is a real capture.

/** Chrome's copy of a part of a web page: the matched styles written inline on each element. */
export const WEB_PAGE_HTML = `<meta charset='utf-8'><h2 style="box-sizing: border-box; margin: 24px 0px 16px; font-size: 24px; font-weight: 600; color: rgb(31, 41, 55); font-family: system-ui; white-space: normal; background-color: rgb(255, 255, 255);">Packing list</h2><p style="box-sizing: border-box; margin: 0px 0px 16px; color: rgb(31, 41, 55); white-space: normal;">Take <strong style="font-weight: 600;">less</strong> than you <em>think</em>, see <a href="https://trips.example/list" style="color: rgb(9, 105, 218); text-decoration: underline;">the list</a>.<img src="https://track.example/p.gif" width="1" height="1"></p><ul style="box-sizing: border-box; margin: 0px 0px 16px; padding-left: 2em; color: rgb(31, 41, 55);">
<li style="box-sizing: border-box;">Clothes
<ol style="margin: 0px;">
<li>socks</li>
<li style="margin-top: 0.25em;">a <code style="padding: 0.2em 0.4em;">rain</code> coat</li>
</ol>
</li>
<li style="margin-top: 0.25em;">Papers</li>
</ul><blockquote style="margin: 0px 0px 16px; padding: 0px 1em; border-left: 0.25em solid rgb(208, 215, 222);"><p style="margin: 0px;">One bag is enough.</p></blockquote><pre style="margin: 0px; white-space: pre;"><code>zip bag
  --tight</code></pre><script>window.pwned = 1</script>`;

export const WEB_PAGE_TEXT = `## Packing list

Take **less** than you *think*, see [the list](https://trips.example/list).

* Clothes
  1. socks
  2. a \`rain\` coat
* Papers

<quote>
  One bag is enough.
</quote>

\`\`\`
zip bag
  --tight
\`\`\``;

const docsSpan = (text: string, style = "") =>
  `<span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:400;font-style:normal;font-variant:normal;text-decoration:none;vertical-align:baseline;white-space:pre;white-space:pre-wrap;${style}">${text}</span>`;
const docsP = (inner: string, role = "") =>
  `<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"${role}>${inner}</p>`;
const docsLi = (level: number, type: string, inner: string) =>
  `<li dir="ltr" style="list-style-type:${type};font-size:11pt;font-family:Arial,sans-serif;color:#000000;white-space:pre;" aria-level="${level}">${docsP(inner, ' role="presentation"')}</li>`;

/** Google Docs: all in a `<b>` that is not bold, a nested list straight in its list, a link's look on a span in it. */
export const GOOGLE_DOCS_HTML = `<meta charset='utf-8'><meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-00000000-7fff-0000-0000-000000000000"><h1 dir="ltr" style="line-height:1.38;margin-top:20pt;margin-bottom:6pt;"><span style="font-size:20pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;white-space:pre-wrap;">Spring fair</span></h1>${docsP(`${docsSpan("Doors open at ")}${docsSpan("nine", "font-weight:700;")}${docsSpan(", see ")}<a href="https://fair.example/" style="text-decoration:none;">${docsSpan("the site", "color:#1155cc;text-decoration:underline;")}</a>${docsSpan(".")}`)}<br /><ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">${docsLi(1, "disc", docsSpan("Stalls"))}<ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">${docsLi(2, "circle", docsSpan("Bread", "font-style:italic;"))}${docsLi(2, "circle", docsSpan("Honey", "color:#ff0000;"))}</ul>${docsLi(1, "disc", docsSpan("Music"))}</ul><ol style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">${docsLi(1, "decimal", docsSpan("Set up"))}${docsLi(1, "decimal", docsSpan("Clean up"))}</ol></b><br class="Apple-interchange-newline">`;

export const GOOGLE_DOCS_TEXT = `# Spring fair

Doors open at **nine**, see [the site](https://fair.example/).

* Stalls
  * *Bread*
  * <color value="red">Honey</color>
* Music
1. Set up
2. Clean up`;

const wordItem = (
  place: "First" | "Middle" | "Last",
  level: number,
  marker: string,
  text: string,
) =>
  `<p class=MsoListParagraphCxSp${place} style='margin-left:${level * 0.5}in;mso-add-space:auto;text-indent:-.25in;mso-list:l0 level${level} lfo1'><![if !supportLists]><span
style='font-family:Symbol;mso-fareast-font-family:Symbol;mso-bidi-font-family:Symbol'><span
style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
</span></span></span><![endif]>${text}<o:p></o:p></p>

`;

/** Word: no list elements, but paragraphs indented by hand with their marker as text; margins in its own sheet. */
export const WORD_HTML = `<html xmlns:v="urn:schemas-microsoft-com:vml"
xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:w="urn:schemas-microsoft-com:office:word"
xmlns="http://www.w3.org/TR/REC-html40">

<head>
<meta http-equiv=Content-Type content="text/html; charset=utf-8">
<meta name=Generator content="Microsoft Word 15">
<link rel=File-List href="clip_filelist.xml">
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Normal</w:View></w:WordDocument></xml><![endif]-->
<style>
<!--
 /* Font Definitions */
 @font-face
	{font-family:Symbol;
	panose-1:5 5 1 2 1 7 6 2 5 7;}
 /* Style Definitions */
 p.MsoNormal, li.MsoNormal, div.MsoNormal
	{mso-style-unhide:no;
	margin-top:0in;
	margin-right:0in;
	margin-bottom:8.0pt;
	margin-left:0in;
	font-size:11.0pt;}
p.MsoListParagraphCxSpFirst, p.MsoListParagraphCxSpMiddle
	{margin-top:0in;
	margin-bottom:0in;}
p.MsoListParagraphCxSpLast
	{margin-top:0in;
	margin-bottom:8.0pt;}
 @list l0
	{mso-list-id:1;
	mso-list-type:hybrid;}
@list l0:level1
	{mso-level-number-format:bullet;
	mso-level-text:\\F0B7;}
ol
	{margin-bottom:0in;}
-->
</style>
</head>

<body lang=EN-US style='tab-interval:.5in;word-wrap:break-word'>
<!--StartFragment-->

<h1><span style='mso-list:Ignore'>1.1<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;
</span></span>Budget<o:p></o:p></h1>

<p class=MsoNormal>Costs for <b>May</b> and
<u>June</u>, by <a href="mailto:ana@office.example">Ana</a>:<o:p></o:p></p>

${wordItem("First", 1, "·", "Rent")}${wordItem("Middle", 2, "o", "<i>office</i>")}${wordItem("Middle", 2, "o", "storage")}${wordItem("Last", 1, "·", "Power")}<p class=MsoNormal>Then:<o:p></o:p></p>

${wordItem("First", 1, "1.", "Sign")}${wordItem("Middle", 2, "a)", "twice")}${wordItem("Last", 1, "2.", "Send")}<!--EndFragment-->
</body>

</html>`;

export const WORD_TEXT = `# 1.1 Budget

Costs for **May** and <u>June</u>, by [Ana](mailto:ana@office.example):

* Rent
  * *office*
  * storage
* Power

Then:

1. Sign
  1. twice
2. Send`;

const wordWebItem = (level: number, text: string) =>
  `<div class="ListContainerWrapper" style="margin:0px;padding:0px;"><ul class="BulletListStyle1" role="list" style="margin:0px;padding:0px;"><li data-leveltext="•" data-listid="1" data-aria-posinset="1" data-aria-level="${level}" role="listitem" style="margin:0px 0px 0px ${level * 24}px;"><p class="Paragraph" style="margin:0px;white-space:pre-wrap;"><span class="TextRun" style="font-size:12pt;"><span class="NormalTextRun">${text}</span></span><span class="EOP">&nbsp;</span></p></li></ul></div>`;

/** Word for the web: each item a list of its own, its depth a level on it. */
export const WORD_WEB_HTML = `<div class="OutlineElement">${wordWebItem(1, "Plan")}${wordWebItem(2, "draft")}${wordWebItem(1, "Ship")}</div>`;
export const WORD_WEB_TEXT = "* Plan \n  * draft \n* Ship ";
