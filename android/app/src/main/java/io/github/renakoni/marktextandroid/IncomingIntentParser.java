package io.github.renakoni.marktextandroid;

import android.content.Intent;
import android.net.Uri;
import android.util.Log;
import androidx.core.content.IntentCompat;
import java.util.Locale;
import java.util.Set;

/** Classifies Android open and share requests before NativeStorage reads their content. */
final class IncomingIntentParser {

    private static final String TAG = "MarkTextAndroid";

    enum Kind {
        IGNORED,
        OPEN_WITH_DOCUMENT,
        SHARE_STREAM,
        SHARE_TEXT,
        REJECTED,
    }

    static final class Result {

        final Kind kind;
        final Uri uri;
        final String text;
        final String rawTitle;
        final String code;

        private Result(Kind kind, Uri uri, String text, String rawTitle, String code) {
            this.kind = kind;
            this.uri = uri;
            this.text = text;
            this.rawTitle = rawTitle;
            this.code = code;
        }

        private static Result ignored() {
            return new Result(Kind.IGNORED, null, null, null, null);
        }

        private static Result openWithDocument(Uri uri) {
            return new Result(Kind.OPEN_WITH_DOCUMENT, uri, null, null, null);
        }

        private static Result shareStream(Uri uri) {
            return new Result(Kind.SHARE_STREAM, uri, null, null, null);
        }

        private static Result shareText(String text, String rawTitle) {
            return new Result(Kind.SHARE_TEXT, null, text, rawTitle, null);
        }

        private static Result rejected(String code) {
            return new Result(Kind.REJECTED, null, null, null, code);
        }
    }

    private IncomingIntentParser() {}

    static boolean isIncomingAction(String action) {
        return (
            Intent.ACTION_VIEW.equals(action) ||
            Intent.ACTION_SEND.equals(action) ||
            Intent.ACTION_SEND_MULTIPLE.equals(action)
        );
    }

    static Result parse(Intent intent) {
        if (intent == null) {
            return Result.ignored();
        }

        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            return parseOpenWith(intent);
        }
        if (Intent.ACTION_SEND.equals(action)) {
            return parseShare(intent);
        }
        if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            Log.w(TAG, "Rejected Android multi-share intent");
            return Result.rejected("UNSUPPORTED_SHARE_DOCUMENT");
        }
        return Result.ignored();
    }

    private static Result parseOpenWith(Intent intent) {
        Uri uri = intent.getData();
        if (uri == null) {
            return Result.rejected("DOCUMENT_URI_MISSING");
        }

        if (!hasOnlyAllowedViewCategories(intent)) {
            Log.w(TAG, "Rejected Android open-with intent with unsupported categories");
            return Result.rejected("INVALID_OPEN_WITH_INTENT");
        }

        if (!"content".equals(uri.getScheme())) {
            Log.w(TAG, "Rejected Android open-with URI with unsupported scheme");
            return Result.rejected("INVALID_SOURCE_URI");
        }

        return Result.openWithDocument(uri);
    }

    private static Result parseShare(Intent intent) {
        if (!hasOnlyAllowedShareCategories(intent)) {
            Log.w(TAG, "Rejected Android share intent with unsupported categories");
            return Result.rejected("INVALID_SHARE_INTENT");
        }

        Uri streamUri;
        try {
            streamUri = getSharedStreamUri(intent);
        } catch (DocumentReadException ex) {
            Log.w(TAG, "Android share stream extra rejected");
            return Result.rejected(ex.code);
        }

        if (streamUri != null) {
            if (!"content".equals(streamUri.getScheme())) {
                Log.w(TAG, "Rejected Android shared URI with unsupported scheme");
                return Result.rejected("INVALID_SHARE_SOURCE_URI");
            }
            return Result.shareStream(streamUri);
        }

        CharSequence sharedText;
        try {
            sharedText = getSharedText(intent);
        } catch (DocumentReadException ex) {
            Log.w(TAG, "Android share text extra rejected");
            return Result.rejected(ex.code);
        }

        if (sharedText != null && sharedText.length() > 0) {
            return parseSharedText(sharedText.toString(), intent);
        }

        return Result.rejected("SHARE_CONTENT_MISSING");
    }

    private static Result parseSharedText(String markdown, Intent intent) {
        String mimeType = normalizeMimeType(intent.getType());
        if (!isSharedTextMimeType(mimeType)) {
            Log.w(TAG, "Rejected Android shared text with unsupported MIME type");
            return Result.rejected("UNSUPPORTED_SHARE_DOCUMENT");
        }

        return Result.shareText(markdown, getSharedTextRawTitle(intent));
    }

    /** EXTRA_TITLE, then EXTRA_SUBJECT, then a fixed fallback — un-normalized. */
    private static String getSharedTextRawTitle(Intent intent) {
        CharSequence titleValue = getOptionalCharSequenceExtra(intent, Intent.EXTRA_TITLE);
        String title = titleValue == null ? "" : titleValue.toString();
        CharSequence subjectValue = getOptionalCharSequenceExtra(intent, Intent.EXTRA_SUBJECT);
        if (title.trim().length() == 0 && subjectValue != null) {
            title = subjectValue.toString();
        }
        if (title == null || title.trim().length() == 0) {
            title = "Shared Markdown";
        }
        return title;
    }

    // ------------------------------------------------------- classification

    static boolean isMarkdownCandidate(String displayName, String mimeType) {
        if (hasMarkdownExtension(displayName)) {
            return true;
        }

        return (
            isMarkdownMimeType(mimeType) ||
            "text/plain".equals(mimeType)
        );
    }

    static boolean isExternalMarkdown(Uri uri, String displayName, String mimeType) {
        return (
            hasMarkdownExtension(displayName) ||
            hasMarkdownExtension(uri.getLastPathSegment()) ||
            isMarkdownMimeType(mimeType)
        );
    }

    static boolean hasMarkdownExtension(String value) {
        String lowerName = value == null ? "" : value.toLowerCase(Locale.US);
        return (
            lowerName.endsWith(".md") ||
            lowerName.endsWith(".markdown") ||
            lowerName.endsWith(".mdown") ||
            lowerName.endsWith(".mkdn") ||
            lowerName.endsWith(".mkd")
        );
    }

    static boolean isMarkdownMimeType(String mimeType) {
        return (
            "text/markdown".equals(mimeType) ||
            "text/x-markdown".equals(mimeType) ||
            "text/vnd.daringfireball.markdown".equals(mimeType)
        );
    }

    static boolean isSharedTextMimeType(String mimeType) {
        return (
            mimeType.length() == 0 ||
            "text/plain".equals(mimeType) ||
            mimeType.startsWith("text/") ||
            isMarkdownMimeType(mimeType)
        );
    }

    static String normalizeMimeType(String mimeType) {
        return mimeType == null ? "" : mimeType.toLowerCase(Locale.US);
    }

    // ------------------------------------------------------------ internals

    private static CharSequence getSharedText(Intent intent) throws DocumentReadException {
        try {
            return intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        } catch (RuntimeException ex) {
            throw new DocumentReadException(
                "INVALID_SHARE_INTENT",
                "This Android share request is not supported"
            );
        }
    }

    private static CharSequence getOptionalCharSequenceExtra(Intent intent, String key) {
        try {
            return intent.getCharSequenceExtra(key);
        } catch (RuntimeException ex) {
            Log.w(TAG, "Ignored malformed Android share text metadata");
            return null;
        }
    }

    private static Uri getSharedStreamUri(Intent intent) throws DocumentReadException {
        try {
            Uri stream = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (stream == null && intent.hasExtra(Intent.EXTRA_STREAM)) {
                throw new DocumentReadException(
                    "INVALID_SHARE_INTENT",
                    "This Android share request is not supported"
                );
            }
            return stream;
        } catch (RuntimeException ex) {
            throw new DocumentReadException(
                "INVALID_SHARE_INTENT",
                "This Android share request is not supported"
            );
        }
    }

    private static boolean hasOnlyAllowedViewCategories(Intent intent) {
        Set<String> categories = intent.getCategories();
        if (categories == null) {
            return true;
        }

        for (String category : categories) {
            if (
                !Intent.CATEGORY_DEFAULT.equals(category) &&
                !Intent.CATEGORY_BROWSABLE.equals(category) &&
                !Intent.CATEGORY_OPENABLE.equals(category)
            ) {
                return false;
            }
        }
        return true;
    }

    private static boolean hasOnlyAllowedShareCategories(Intent intent) {
        Set<String> categories = intent.getCategories();
        if (categories == null) {
            return true;
        }

        for (String category : categories) {
            if (!Intent.CATEGORY_DEFAULT.equals(category)) {
                return false;
            }
        }
        return true;
    }
}
