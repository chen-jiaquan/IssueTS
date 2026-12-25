package com.issuests.mobile;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.annotation.NonNull;
import androidx.webkit.WebViewAssetLoader;

import java.util.Locale;

/**
 * Android 开发调试壳：
 * - 默认通过 WebViewAssetLoader 以 https://appassets.androidplatform.net/ 提供本地 assets，
 *   规避 file:// 下 ES module 的 CORS 限制；
 * - Debug 包开启 WebView 远程调试（chrome://inspect），Release 包关闭；
 * - 支持通过 Intent extra 切换调试地址：
 *   --es url http://10.0.2.2:5175/          连接宿主机 Vite dev server
 *   --es api_base http://10.0.2.2:3000/api  离线包模式下注入 H5 API 基址
 *   仅允许本机开发地址，避免任意外链加载。
 */
public class MainActivity extends Activity {
  private static final String ASSET_ORIGIN = "https://appassets.androidplatform.net/";
  private static final String ASSET_URL = ASSET_ORIGIN + "assets/index.html";
  private WebView web;

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);

    WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
        .build();

    web = new WebView(this);
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
    web.setWebViewClient(new WebViewClient() {
      @NonNull
      @Override
      public WebResourceResponse shouldInterceptRequest(WebView view, @NonNull WebResourceRequest request) {
        return assetLoader.shouldInterceptRequest(request.getUrl());
      }
    });

    loadFromIntent(getIntent());
    setContentView(web);
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    loadFromIntent(intent);
  }

  private void loadFromIntent(Intent intent) {
    if (web == null || intent == null) return;
    String target = resolveTargetUrl(intent.getStringExtra("url"));
    String apiBase = intent.getStringExtra("api_base");
    if (apiBase != null && isLocalDevUrl(apiBase.trim())) {
      Uri uri = Uri.parse(target).buildUpon()
          .appendQueryParameter("api_base", apiBase.trim())
          .build();
      target = uri.toString();
    }
    Log.d("IssueTS", "loadFromIntent url=" + target + " api_base=" + apiBase);
    web.loadUrl(target);
  }

  @SuppressWarnings("deprecation")
  @Override
  public void onBackPressed() {
    if (web != null && web.canGoBack()) web.goBack();
    else super.onBackPressed();
  }

  private static String resolveTargetUrl(String raw) {
    if (raw == null) return ASSET_URL;
    String value = raw.trim();
    if (value.startsWith(ASSET_URL) || isLocalDevUrl(value)) return value;
    return ASSET_URL;
  }

  private static boolean isLocalDevUrl(String value) {
    if (value.isEmpty() || (!value.startsWith("http://") && !value.startsWith("https://"))) return false;
    try {
      String host = Uri.parse(value).getHost();
      if (host == null) return false;
      String lower = host.toLowerCase(Locale.ROOT);
      return lower.equals("10.0.2.2") || lower.equals("10.0.3.2")
          || lower.equals("localhost") || lower.equals("127.0.0.1");
    } catch (Exception e) {
      return false;
    }
  }
}
