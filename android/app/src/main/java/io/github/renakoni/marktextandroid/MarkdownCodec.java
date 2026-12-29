package io.github.renakoni.marktextandroid;

import com.ibm.icu.text.CharsetDetector;
import com.ibm.icu.text.CharsetMatch;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** Strict Markdown byte conversion with BOM and ICU detection. */
final class MarkdownCodec {

    // Replacing a valid UTF-8 reading requires stronger evidence than recovering invalid bytes.
    private static final int DETECTION_CONFIDENCE_THRESHOLD = 50;
    private static final int UTF8_OVERRIDE_CONFIDENCE = 85;

    private static final byte[] UTF8_BOM = new byte[] { (byte) 0xEF, (byte) 0xBB, (byte) 0xBF };
    private static final byte[] UTF16BE_BOM = new byte[] { (byte) 0xFE, (byte) 0xFF };
    private static final byte[] UTF16LE_BOM = new byte[] { (byte) 0xFF, (byte) 0xFE };
    private static final byte[] UTF32BE_BOM = new byte[] { 0x00, 0x00, (byte) 0xFE, (byte) 0xFF };
    private static final byte[] UTF32LE_BOM = new byte[] { (byte) 0xFF, (byte) 0xFE, 0x00, 0x00 };

    private MarkdownCodec() {}

    static byte[] encode(String markdown, MarkdownWriteOptions writeOptions) throws DocumentReadException {
        Charset charset = getCharset(writeOptions.encoding);
        try {
            ByteBuffer buffer = strictEncode(markdown, charset);
            // Some legacy encoders accept more than one character for a byte
            // (e.g. Shift_JIS yen and backslash). REPORT alone cannot catch it.
            if (!charset.name().startsWith("UTF-") && !charset.equals(StandardCharsets.US_ASCII)
                && !markdown.contentEquals(charset.newDecoder().decode(buffer.asReadOnlyBuffer()))) {
                throw new DocumentReadException(
                    "DOCUMENT_ENCODING_FAILED",
                    "The selected encoding would change the Markdown text"
                );
            }
            byte[] bom = encodingBom(writeOptions);
            byte[] bytes = new byte[bom.length + buffer.remaining()];
            System.arraycopy(bom, 0, bytes, 0, bom.length);
            buffer.get(bytes, bom.length, buffer.remaining());
            return bytes;
        } catch (CharacterCodingException ex) {
            throw new DocumentReadException(
                "DOCUMENT_ENCODING_FAILED",
                "Could not encode Markdown with the selected encoding"
            );
        }
    }

    private static ByteBuffer strictEncode(String text, Charset charset) throws CharacterCodingException {
        return charset
            .newEncoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .encode(CharBuffer.wrap(text));
    }

    static DecodedMarkdown decode(byte[] bytes) throws DocumentReadException {
        Bom bom = detectBom(bytes);
        if (bom != null) {
            return new DecodedMarkdown(strictDecode(bytes, bom.offset, bom.encoding), bom.encoding, true);
        }
        String encoding = detectEncodingWithoutBom(bytes);
        if (encoding == null) {
            // An unrecognized UTF-16/32 stream must not become UTF-8 with embedded NULs.
            if (containsNul(bytes)) {
                throw new DocumentReadException("DOCUMENT_ENCODING_FAILED", "Could not identify Markdown encoding");
            }
            encoding = "utf8";
        }
        return new DecodedMarkdown(strictDecode(bytes, 0, encoding), encoding, false);
    }

    private static String strictDecode(
        byte[] bytes,
        int offset,
        String encoding
    ) throws DocumentReadException {
        Charset charset = getCharset(encoding);
        try {
            return charset
                .newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes, offset, bytes.length - offset))
                .toString();
        } catch (CharacterCodingException | IndexOutOfBoundsException ex) {
            throw new DocumentReadException(
                "DOCUMENT_ENCODING_FAILED",
                "Could not decode Markdown with the selected encoding"
            );
        }
    }

    private static String detectEncodingWithoutBom(byte[] bytes) {
        if (isAscii(bytes)) return null;
        CharsetMatch match;
        try {
            match = new CharsetDetector().setText(bytes).detect();
        } catch (RuntimeException ex) {
            return null;
        }
        // Only accept the top candidate, and only if saving reproduces the exact input bytes.
        if (match == null || match.getConfidence() < DETECTION_CONFIDENCE_THRESHOLD) return null;
        String encoding = supportedEncodingForCharsetName(match.getName());
        if (encoding == null) return null;
        if (match.getConfidence() < UTF8_OVERRIDE_CONFIDENCE && roundTrips(bytes, "utf8")) return null;
        return roundTrips(bytes, encoding) ? encoding : null;
    }

    private static boolean isAscii(byte[] bytes) {
        for (byte value : bytes) {
            // Positive means 0x01-0x7F: negative is a high byte, zero is NUL.
            if (value <= 0) {
                return false;
            }
        }
        return true;
    }

    private static boolean containsNul(byte[] bytes) {
        for (byte value : bytes) {
            if (value == 0) {
                return true;
            }
        }
        return false;
    }

    private static boolean roundTrips(byte[] bytes, String encoding) {
        try {
            String text = strictDecode(bytes, 0, encoding);
            return ByteBuffer.wrap(bytes).equals(strictEncode(text, getCharset(encoding)));
        } catch (DocumentReadException | CharacterCodingException ex) {
            return false;
        }
    }

    private static String supportedEncodingForCharsetName(String charsetName) {
        String normalized = charsetName == null ? "" : charsetName.trim().toLowerCase(Locale.US);
        switch (normalized) {
            case "utf-8":
                return "utf8";
            case "utf-16be":
                return "utf16be";
            case "utf-16le":
                return "utf16le";
            case "utf-32be":
                return "utf32be";
            case "utf-32le":
                return "utf32le";
            case "gb18030":
                return "gb18030";
            case "big5":
                return "big5";
            case "shift_jis":
                return "shiftjis";
            case "euc-jp":
                return "eucjp";
            case "euc-kr":
                return "euckr";
            // ISO-8859-1 reports map onto cp1252, the Latin-1-family
            // superset the app already exposes; the two only disagree inside
            // the 0x80-0x9F control range, which real text does not use.
            case "iso-8859-1":
            case "windows-1252":
                return "cp1252";
            case "iso-8859-2":
                return "iso88592";
            case "windows-1250":
                return "windows1250";
            case "iso-8859-5":
                return "iso88595";
            case "windows-1251":
                return "cp1251";
            case "koi8-r":
                return "koi8r";
            case "ibm866":
                return "cp866";
            case "iso-8859-6":
                return "arabic";
            case "windows-1256":
                return "cp1256";
            case "iso-8859-7":
                return "greek";
            case "windows-1253":
                return "cp1253";
            case "iso-8859-8":
            case "iso-8859-8-i":
                return "hebrew";
            case "windows-1255":
                return "cp1255";
            case "iso-8859-9":
                return "latin5";
            case "windows-1254":
                return "cp1254";
            default:
                return null;
        }
    }

    private static Charset getCharset(String encoding) throws DocumentReadException {
        try {
            return Charset.forName(charsetName(encoding));
        } catch (IllegalArgumentException ex) {
            throw new DocumentReadException(
                "DOCUMENT_ENCODING_UNSUPPORTED",
                "Selected Markdown encoding is not supported on this device"
            );
        }
    }

    private static String charsetName(String encoding) {
        switch (encoding) {
            case "ascii":
                return StandardCharsets.US_ASCII.name();
            case "utf8":
                return StandardCharsets.UTF_8.name();
            case "utf16be":
                return StandardCharsets.UTF_16BE.name();
            case "utf16le":
                return StandardCharsets.UTF_16LE.name();
            case "utf32be":
                return "UTF-32BE";
            case "utf32le":
                return "UTF-32LE";
            case "latin3":
                return "ISO-8859-3";
            case "iso885915":
                return "ISO-8859-15";
            case "cp1252":
                return "windows-1252";
            case "arabic":
                return "ISO-8859-6";
            case "cp1256":
                return "windows-1256";
            case "latin4":
                return "ISO-8859-4";
            case "cp1257":
                return "windows-1257";
            case "iso88592":
                return "ISO-8859-2";
            case "windows1250":
                return "windows-1250";
            case "cp866":
                return "IBM866";
            case "iso88595":
                return "ISO-8859-5";
            case "koi8r":
                return "KOI8-R";
            case "koi8u":
                return "KOI8-U";
            case "cp1251":
                return "windows-1251";
            case "iso885913":
                return "ISO-8859-13";
            case "greek":
                return "ISO-8859-7";
            case "cp1253":
                return "windows-1253";
            case "hebrew":
                return "ISO-8859-8";
            case "cp1255":
                return "windows-1255";
            case "latin5":
                return "ISO-8859-9";
            case "cp1254":
                return "windows-1254";
            case "gb2312":
                return "GB2312";
            case "gb18030":
                return "GB18030";
            case "gbk":
                return "GBK";
            case "big5":
                return "Big5";
            case "big5hkscs":
                return "Big5-HKSCS";
            case "shiftjis":
                return "Shift_JIS";
            case "eucjp":
                return "EUC-JP";
            case "euckr":
                return "EUC-KR";
            case "latin6":
                return "ISO-8859-10";
            default:
                throw new IllegalArgumentException("Unknown Markdown encoding");
        }
    }

    private static byte[] encodingBom(MarkdownWriteOptions writeOptions) {
        if (!writeOptions.writeBom) {
            return new byte[0];
        }

        switch (writeOptions.encoding) {
            case "utf8":
                return UTF8_BOM;
            case "utf16be":
                return UTF16BE_BOM;
            case "utf16le":
                return UTF16LE_BOM;
            case "utf32be":
                return UTF32BE_BOM;
            case "utf32le":
                return UTF32LE_BOM;
            default:
                return new byte[0];
        }
    }

    // UTF-32 BOMs are checked before UTF-16: the UTF-16LE BOM is a prefix of
    // the UTF-32LE BOM, so the longer sniff has to win.
    private static Bom detectBom(byte[] bytes) {
        if (startsWith(bytes, UTF8_BOM)) {
            return new Bom("utf8", UTF8_BOM.length);
        }
        if (startsWith(bytes, UTF32BE_BOM)) {
            return new Bom("utf32be", UTF32BE_BOM.length);
        }
        if (startsWith(bytes, UTF32LE_BOM)) {
            return new Bom("utf32le", UTF32LE_BOM.length);
        }
        if (startsWith(bytes, UTF16BE_BOM)) {
            return new Bom("utf16be", UTF16BE_BOM.length);
        }
        if (startsWith(bytes, UTF16LE_BOM)) {
            return new Bom("utf16le", UTF16LE_BOM.length);
        }
        return null;
    }

    private static boolean startsWith(byte[] bytes, byte[] prefix) {
        if (bytes.length < prefix.length) {
            return false;
        }
        for (int index = 0; index < prefix.length; index++) {
            if (bytes[index] != prefix[index]) {
                return false;
            }
        }
        return true;
    }

    private static final class Bom {

        final String encoding;
        final int offset;

        Bom(String encoding, int offset) {
            this.encoding = encoding;
            this.offset = offset;
        }
    }
}
