package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public class MarkdownCodecTest {

    private static final String SIMPLIFIED_CHINESE =
        "# 项目说明\n\n这是一个用于测试字符编码检测的中文文档。软件在打开没有字节顺序标记的文件时,"
            + "需要根据内容判断使用哪一种编码。为了保证判断的可靠性,检测结果必须能够完整地还原原始字节,"
            + "否则就退回默认设置。\n";

    private static final String TRADITIONAL_CHINESE =
        "# 專案說明\n\n這是一個用於測試字元編碼偵測的中文文件。軟體在開啟沒有位元組順序標記的檔案時,"
            + "需要根據內容判斷使用哪一種編碼。為了確保判斷可靠,偵測結果必須能夠完整還原原始位元組,"
            + "否則就退回預設設定。\n";

    private static final String JAPANESE =
        "# 設定の説明\n\nこれは文字コード判定を試すための日本語の文書です。バイト順マークのないファイルを"
            + "開くとき、内容から符号化方式を推定します。推定結果は元のバイト列を完全に復元できる場合だけ"
            + "採用され、そうでなければ既定の設定に戻ります。\n";

    private static final String KOREAN =
        "# 설정 설명\n\n한국어 문서입니다. 인코딩 감지 기능을 시험하기 위한 자연스러운 문장입니다."
            + " 바이트 순서 표시가 없는 파일이라도 내용을 통해 판별할 수 있어야 합니다.\n";

    private static final String FRENCH =
        "# Réglages de l'éditeur\n\nCe document sert à vérifier la détection du codage des"
            + " caractères. Lorsqu'un fichier est ouvert sans marque d'ordre des octets,"
            + " l'application doit déterminer le codage à partir du contenu, sinon elle"
            + " revient au réglage par défaut choisi par l'utilisateur. Écrire « déjà vu »,"
            + " « cœur » ou « très tôt » ne doit pas être corrompu.\n";

    private static final String ASCII_DOC =
        "# Plain ASCII document\n\nThis document uses only ASCII characters, long enough"
            + " that the UTF-16 and UTF-32 recognizers see a full window of printable"
            + " code units and report a decisive verdict.\n";

    @Test
    public void actualDetectorPreservesTextAndOriginalBytes() throws Exception {
        assertDetects(SIMPLIFIED_CHINESE, "UTF-8", "utf8");
        assertDetects(SIMPLIFIED_CHINESE, "GBK", "gb18030");
        assertDetects(TRADITIONAL_CHINESE, "Big5", "big5");
        assertDetects(JAPANESE, "Shift_JIS", "shiftjis");
        assertDetects(KOREAN, "EUC-KR", "euckr");
        assertDetects(FRENCH, "windows-1252", "cp1252");
        assertDetects(ASCII_DOC, "UTF-16LE", "utf16le");
        assertDetects(ASCII_DOC, "UTF-16BE", "utf16be");
        assertDetects(ASCII_DOC, "UTF-32LE", "utf32le");
        assertDetects(ASCII_DOC, "UTF-32BE", "utf32be");
    }

    private static void assertDetects(String text, String charset, String encoding) throws Exception {
        byte[] bytes = text.getBytes(charset);
        DecodedMarkdown decoded = MarkdownCodec.decode(bytes);
        assertEquals(charset, encoding, decoded.encoding);
        assertEquals(charset, text, decoded.markdown);
        assertFalse(decoded.hasBom);
        assertArrayEquals(charset, bytes, MarkdownCodec.encode(decoded.markdown, new MarkdownWriteOptions(decoded.encoding, false)));
    }

    @Test
    public void unicodeBomWinsIncludingUtf32WithAUtf16Prefix() throws Exception {
        for (String encoding : new String[] { "utf8", "utf16le", "utf16be", "utf32le", "utf32be" }) {
            byte[] bytes = MarkdownCodec.encode("A 中文", new MarkdownWriteOptions(encoding, true));
            DecodedMarkdown decoded = MarkdownCodec.decode(bytes);
            assertEquals(encoding, decoded.encoding);
            assertEquals("A 中文", decoded.markdown);
            assertTrue(decoded.hasBom);
        }
    }

    @Test
    public void rejectsUncertainBinaryOrTruncatedInput() {
        for (byte[] bytes : new byte[][] {
            { 65, 0, 66, 0, 10, 0 }, // BOM-less UTF-16LE too short to identify
            { 65, 66, 0, 67, 68 },
            { (byte) 0xC3, 0x28, (byte) 0x81, 0x40 },
            { (byte) 0xEF, (byte) 0xBB, (byte) 0xBF, (byte) 0xC3 },
        }) {
            DocumentReadException error = assertThrows(DocumentReadException.class, () -> MarkdownCodec.decode(bytes));
            assertEquals("DOCUMENT_ENCODING_FAILED", error.code);
        }
    }

    @Test
    public void shiftJisDoesNotSilentlyChangeCharactersOnSave() throws Exception {
        MarkdownWriteOptions options = new MarkdownWriteOptions("shiftjis", false);
        String text = "日本語 ? \\ ~\r\n";
        assertArrayEquals(text.getBytes("Shift_JIS"), MarkdownCodec.encode(text, options));
        for (String alias : new String[] { "price \u00a5100", "overline \u203e" }) {
            DocumentReadException error = assertThrows(DocumentReadException.class, () -> MarkdownCodec.encode(alias, options));
            assertEquals("DOCUMENT_ENCODING_FAILED", error.code);
        }
    }
}
