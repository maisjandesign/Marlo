package com.marlo.liquid;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputFilter;
import android.text.InputType;
import android.util.Log;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Set;

public final class MainActivity extends Activity implements SensorEventListener {
    private static final String ORIGIN = "https://marlo.invalid";
    private static final String ENTRY = ORIGIN + "/index.html";
    private static final int BUBBLES = 1;
    private static final String[] MODES = {"Liquid", "Пузыри"};
    private static final String[] STYLES = {"Neon", "Paint", "Metallic", "Heat"};
    private static final String[] SPEED_LABELS = {"Медленно", "Средне", "Быстро"};
    private static final double[] FADE_VALUES = {.990, .983, .965};
    private static final double[] BUBBLE_DELAYS = {.95, .65, .42};
    private static final String[] DURATIONS = {"Без ограничения", "5 минут", "10 минут", "20 минут", "30 минут"};
    private static final int[] MINUTES = {0, 5, 10, 20, 30};

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable sessionCheck = this::checkSession;
    private WebView web;
    private AlertDialog parentDialog;
    private SharedPreferences prefs;
    private ParentAuth auth;
    private ActivityManager activityManager;
    private DevicePolicyManager policy;
    private ComponentName admin;
    private SensorManager sensors;
    private boolean resumed;
    private boolean webReady;
    private boolean sessionEnded;
    private boolean forceCpu;
    private boolean retryOnResume;
    private int rendererRestarts;
    private long lastFeedback;
    private long lastShake;
    private long firstShake;
    private int shakes;
    private boolean sensorReady;
    private float gravityX, gravityY, gravityZ;
    private boolean shakeReleased;
    private long runtimeDeadline;
    private long wallDeadline;

    @Override
    public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences("parent", MODE_PRIVATE);
        auth = new ParentAuth(prefs);
        activityManager = getSystemService(ActivityManager.class);
        policy = getSystemService(DevicePolicyManager.class);
        sensors = getSystemService(SensorManager.class);
        admin = new ComponentName(this, Admin.class);
        applyBrightness();
        createRenderer();
        immersive();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void createRenderer() {
        webReady = false;
        WebView view = new WebView(this);
        web = view;
        view.setBackgroundColor(Color.rgb(10, 12, 21));
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.setHapticFeedbackEnabled(true);
        view.setOnLongClickListener(ignored -> true);

        WebSettings settings = view.getSettings();
        // The bridge is available only to the app's bundled assets, served below.
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String path = request.getUrl().getPath();
                if (path != null && "GET".equals(request.getMethod()) &&
                        "https".equals(request.getUrl().getScheme()) &&
                        "marlo.invalid".equals(request.getUrl().getEncodedAuthority())) {
                    String type;
                    switch (path) {
                        case "/index.html": type = "text/html"; break;
                        case "/liquid.css": type = "text/css"; break;
                        case "/liquid.js":
                        case "/bubbles.js":
                        case "/gpu.js":
                        case "/cpu.js": type = "text/javascript"; break;
                        default: type = null;
                    }
                    if (type != null) {
                        try {
                            return new WebResourceResponse(type, "UTF-8", getAssets().open(path.substring(1)));
                        } catch (IOException error) {
                            Log.e("Marlo", "Could not load bundled asset", error);
                        }
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                        java.util.Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }

            @Override
            public void onPageFinished(WebView container, String url) {
                if (web != container || !gameUrl().equals(url)) return;
                webReady = true;
                applySettings();
                syncPlay();
            }

            @Override
            public boolean onRenderProcessGone(WebView container, RenderProcessGoneDetail details) {
                if (container != web) return true;
                Log.w("Marlo", "WebView renderer stopped; switching to Canvas");
                ((android.view.ViewGroup) container.getParent()).removeView(container);
                container.destroy();
                web = null;
                webReady = false;
                forceCpu = true;
                if (++rendererRestarts <= 2) {
                    if (resumed) createRenderer();
                    else retryOnResume = true;
                } else {
                    showMessage("Графика недоступна", "Закройте и снова откройте Marlo. Если ошибка повторяется, обновите Android System WebView.");
                }
                return true;
            }
        });
        view.addJavascriptInterface(new Bridge(), "MarloNative");
        setContentView(view);
        view.loadUrl(gameUrl());
    }

    private String gameUrl() {
        if (settingIndex("mode", MODES.length, 0) == BUBBLES) return ENTRY + "?mode=bubbles";
        return forceCpu ? ENTRY + "?renderer=cpu" : ENTRY;
    }

    private void immersive() {
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
            WindowInsetsController bars = window.getInsetsController();
            if (bars != null) {
                bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                bars.hide(WindowInsets.Type.systemBars());
            }
        } else {
            window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused && parentDialog == null) immersive();
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        if (retryOnResume) {
            retryOnResume = false;
            createRenderer();
        }
        if (web != null) web.onResume();
        Sensor accelerometer = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        if (accelerometer != null) sensors.registerListener(this, accelerometer, SensorManager.SENSOR_DELAY_GAME);
        checkSession();
        syncPlay();
        if (!auth.enrolled() && !prefs.getBoolean("setup_seen", false) && parentDialog == null) {
            prefs.edit().putBoolean("setup_seen", true).apply();
            enroll(this::showOptions);
        }
    }

    @Override
    protected void onPause() {
        resumed = false;
        syncPlay();
        if (web != null) web.onPause();
        sensors.unregisterListener(this);
        sensorReady = false;
        shakes = 0;
        handler.removeCallbacks(sessionCheck);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (parentDialog != null) parentDialog.dismiss();
        if (web != null) {
            ((android.view.ViewGroup) web.getParent()).removeView(web);
            web.removeJavascriptInterface("MarloNative");
            web.destroy();
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        // Gameplay has no back action. Android still owns the system unpin gesture.
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (!resumed || parentDialog != null) return;
        float x = event.values[0], y = event.values[1], z = event.values[2];
        if (!sensorReady) {
            gravityX = x;
            gravityY = y;
            gravityZ = z;
            sensorReady = true;
            shakeReleased = true;
            return;
        }
        gravityX += .1f * (x - gravityX);
        gravityY += .1f * (y - gravityY);
        gravityZ += .1f * (z - gravityZ);
        float dx = x - gravityX, dy = y - gravityY, dz = z - gravityZ;
        float impulse = dx * dx + dy * dy + dz * dz;
        if (impulse < 36) shakeReleased = true;
        long now = SystemClock.elapsedRealtime();
        if (impulse < 196 || !shakeReleased || now - lastShake < 270) return;
        shakeReleased = false;
        lastShake = now;
        if (shakes == 0 || now - firstShake > 1900) {
            firstShake = now;
            shakes = 0;
        }
        if (++shakes == 3) {
            shakes = 0;
            requestParent();
        }
    }

    private final class Bridge {
        @JavascriptInterface
        public void settings() {
            runOnUiThread(MainActivity.this::requestParent);
        }

        @JavascriptInterface
        public void feedback() {
            runOnUiThread(() -> {
                long now = SystemClock.elapsedRealtime();
                if (web != null && resumed && parentDialog == null && !sessionEnded &&
                        prefs.getBoolean("vibration", false) && now - lastFeedback >= 100) {
                    lastFeedback = now;
                    web.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                }
            });
        }
    }

    private void requestParent() {
        if (!resumed || isFinishing() || parentDialog != null) return;
        authenticate(false);
    }

    private void authenticate(boolean recovery) {
        if (!auth.enrolled()) {
            enroll(this::showOptions);
            return;
        }
        EditText input = credentialInput(recovery ? "Код восстановления" : "PIN", recovery);
        AlertDialog.Builder builder = new AlertDialog.Builder(this)
                .setTitle(recovery ? "Восстановление доступа" : "PIN родителя")
                .setView(wrap(input))
                .setNegativeButton("Отмена", null)
                .setPositiveButton("Продолжить", null);
        if (!recovery && auth.hasRecovery()) {
            builder.setNeutralButton("Забыл PIN", (dialog, which) -> authenticate(true));
        }
        AlertDialog dialog = builder.create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(button -> {
                    if (auth.verify(input.getText().toString(), recovery)) {
                        if (recovery || auth.needsUpgrade()) enroll(this::showOptions);
                        else showOptions();
                    } else {
                        long seconds = auth.waitSeconds();
                        input.setError(seconds > 0 ? "Повторите через " + seconds + " с" : "Неверный код");
                    }
                }));
        present(dialog, input);
    }

    private void enroll(Runnable success) {
        EditText pin = credentialInput("Новый PIN", false);
        EditText confirm = credentialInput("Повторите PIN", false);
        LinearLayout body = column();
        body.addView(label("Введите от 4 до 8 цифр."));
        body.addView(pin);
        body.addView(confirm);
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Установите PIN родителя")
                .setView(body)
                .setNegativeButton("Отмена", null)
                .setPositiveButton("Продолжить", null)
                .create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(button -> {
                    String value = pin.getText().toString();
                    if (!value.matches("[0-9]{4,8}")) pin.setError("Введите от 4 до 8 цифр");
                    else if (!value.contentEquals(confirm.getText())) confirm.setError("PIN не совпадает");
                    else showRecoveryCode(value, success);
                }));
        present(dialog, pin);
    }

    private void showRecoveryCode(String pin, Runnable success) {
        String code = auth.recoveryCode();
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Сохраните код восстановления")
                .setMessage(code + "\n\nЭтот код позволит сменить PIN. Marlo покажет его один раз.")
                .setNegativeButton("Отмена", null)
                .setPositiveButton("Код сохранён", null)
                .create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(button -> {
                    if (auth.save(pin, code)) success.run();
                    else Toast.makeText(this, "Не удалось сохранить PIN", Toast.LENGTH_LONG).show();
                }));
        present(dialog, null, true);
    }

    private void showOptions() {
        boolean owner = policy.isDeviceOwnerApp(getPackageName());
        int mode = activityManager.getLockTaskModeState();
        String lock = mode == ActivityManager.LOCK_TASK_MODE_LOCKED ? "Снять Kiosk Mode"
                : mode == ActivityManager.LOCK_TASK_MODE_PINNED ? "Снять закрепление"
                : owner ? "Включить Kiosk Mode" : "Закрепить Marlo";
        String[] choices = {"Настройки", lock,
                sessionEnded ? "Начать новую сессию" : "Очистить полотно", "Сменить PIN", "Выйти из Marlo"};
        String title = mode == ActivityManager.LOCK_TASK_MODE_LOCKED ? "Родительское меню · Kiosk"
                : mode == ActivityManager.LOCK_TASK_MODE_PINNED ? "Родительское меню · Закреплено"
                : "Родительское меню";
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(title)
                .setItems(choices, null)
                .setNegativeButton("Закрыть", null)
                .create();
        dialog.setOnShowListener(ignored -> dialog.getListView().setOnItemClickListener((list, row, which, id) -> {
            switch (which) {
                case 0: showSettings(); break;
                case 1: changeLock(owner, mode); break;
                case 2:
                    if (sessionEnded) {
                        resetSession();
                        checkSession();
                    }
                    runScript("window.marlo.clear()");
                    dialog.dismiss();
                    break;
                case 3: enroll(this::showOptions); break;
                case 4: exitMarlo(); break;
                default: break;
            }
        }));
        present(dialog, null);
    }

    private void changeLock(boolean owner, int mode) {
        if (mode != ActivityManager.LOCK_TASK_MODE_NONE) {
            try {
                stopLockTask();
                showOptions();
            } catch (SecurityException | IllegalStateException error) {
                reportLockError(error);
            }
            return;
        }

        String title = owner ? "Kiosk Mode" : "Закрепление экрана";
        String explanation = owner
                ? "Android скроет системную навигацию, шторку и переключение приложений. Чтобы снять Kiosk, откройте родительское меню и введите PIN."
                : "Android может запросить подтверждение. Системный жест открепления остаётся доступным. Включите запрос PIN устройства при откреплении в настройках Android.";
        AlertDialog confirm = new AlertDialog.Builder(this)
                .setTitle(title)
                .setMessage(explanation)
                .setNegativeButton("Отмена", (dialog, which) -> showOptions())
                .setPositiveButton("Включить", (dialog, which) -> startParentLock(owner))
                .create();
        present(confirm, null);
    }

    private void startParentLock(boolean owner) {
        try {
            if (owner) {
                Set<String> packages = new LinkedHashSet<>(Arrays.asList(policy.getLockTaskPackages(admin)));
                packages.add(getPackageName());
                policy.setLockTaskPackages(admin, packages.toArray(new String[0]));
                if (Build.VERSION.SDK_INT >= 28) {
                    policy.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE);
                }
                if (!policy.isLockTaskPermitted(getPackageName())) {
                    throw new IllegalStateException("Lock Task allowlist was not applied");
                }
            }
            startLockTask();
        } catch (SecurityException | IllegalStateException error) {
            reportLockError(error);
        }
    }

    private void exitMarlo() {
        try {
            if (activityManager.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE) stopLockTask();
            prefs.edit().remove("session_deadline").apply();
            finishAndRemoveTask();
        } catch (SecurityException | IllegalStateException error) {
            reportLockError(error);
        }
    }

    private void reportLockError(RuntimeException error) {
        Log.w("Marlo", "Android lock command failed", error);
        showMessage("Блокировка Android", "Android отклонил команду. Проверьте настройки устройства и статус Device Owner.");
    }

    private void showSettings() {
        LinearLayout body = column();
        int currentMode = settingIndex("mode", MODES.length, 0);
        Spinner game = select(body, "Режим", MODES, currentMode);

        LinearLayout liquidOptions = new LinearLayout(this);
        liquidOptions.setOrientation(LinearLayout.VERTICAL);
        body.addView(liquidOptions);
        Spinner style = select(liquidOptions, "Визуальный стиль", STYLES, settingIndex("style", STYLES.length, 0));
        Spinner fade = select(liquidOptions, "Растворение жидкости", SPEED_LABELS,
                settingIndex("fade", SPEED_LABELS.length, 1));

        LinearLayout bubbleOptions = new LinearLayout(this);
        bubbleOptions.setOrientation(LinearLayout.VERTICAL);
        body.addView(bubbleOptions);
        Spinner bubbleSpeed = select(bubbleOptions, "Темп пузырей", SPEED_LABELS,
                settingIndex("bubble_speed", SPEED_LABELS.length, 0));
        liquidOptions.setVisibility(currentMode == BUBBLES ? View.GONE : View.VISIBLE);
        bubbleOptions.setVisibility(currentMode == BUBBLES ? View.VISIBLE : View.GONE);
        game.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                liquidOptions.setVisibility(position == BUBBLES ? View.GONE : View.VISIBLE);
                bubbleOptions.setVisibility(position == BUBBLES ? View.VISIBLE : View.GONE);
            }

            @Override public void onNothingSelected(AdapterView<?> parent) {}
        });

        SeekBar brightness = slider(body, "Яркость экрана", 15, 100, prefs.getInt("brightness", 65));
        SeekBar intensity = slider(body, "Интенсивность эффектов", 25, 135, prefs.getInt("intensity", 100));
        Spinner limit = select(body, "Длительность сессии", DURATIONS, settingIndex("limit", DURATIONS.length, 0));
        Switch sound = toggle(body, "Звук", "sound");
        Switch vibration = toggle(body, "Вибрация", "vibration");
        ScrollView scroll = new ScrollView(this);
        scroll.addView(body);

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Настройки Marlo")
                .setView(scroll)
                .setNegativeButton("Назад", (ignored, which) -> showOptions())
                .setPositiveButton("Сохранить", (ignored, which) -> {
                    int selectedMode = game.getSelectedItemPosition();
                    int selectedLimit = limit.getSelectedItemPosition();
                    boolean changedLimit = selectedLimit != settingIndex("limit", DURATIONS.length, 0);
                    prefs.edit().putInt("mode", selectedMode)
                            .putInt("style", style.getSelectedItemPosition())
                            .putInt("brightness", brightness.getProgress() + 15)
                            .putInt("intensity", intensity.getProgress() + 25)
                            .putInt("fade", fade.getSelectedItemPosition())
                            .putInt("bubble_speed", bubbleSpeed.getSelectedItemPosition())
                            .putInt("limit", selectedLimit)
                            .putBoolean("sound", sound.isChecked())
                            .putBoolean("vibration", vibration.isChecked())
                            .apply();
                    if (changedLimit) {
                        resetSession();
                        checkSession();
                    }
                    applyBrightness();
                    if (selectedMode != currentMode && web != null) {
                        webReady = false;
                        web.loadUrl(gameUrl());
                    } else {
                        applySettings();
                    }
                    showOptions();
                }).create();
        present(dialog, null);
    }

    private void resetSession() {
        prefs.edit().remove("session_deadline").apply();
        wallDeadline = 0;
        runtimeDeadline = 0;
        sessionEnded = false;
    }

    private void checkSession() {
        handler.removeCallbacks(sessionCheck);
        int minutes = MINUTES[settingIndex("limit", DURATIONS.length, 0)];
        if (!resumed || minutes == 0 || isFinishing()) return;
        if (wallDeadline == 0) {
            long now = System.currentTimeMillis();
            long maxDuration = minutes * 60_000L;
            wallDeadline = prefs.getLong("session_deadline", 0);
            if (wallDeadline == 0) {
                wallDeadline = now + maxDuration;
                prefs.edit().putLong("session_deadline", wallDeadline).apply();
            }
            runtimeDeadline = SystemClock.elapsedRealtime() + Math.min(maxDuration, wallDeadline - now);
        }
        long remaining = Math.min(wallDeadline - System.currentTimeMillis(), runtimeDeadline - SystemClock.elapsedRealtime());
        if (remaining > 0) {
            handler.postDelayed(sessionCheck, remaining);
            return;
        }
        sessionEnded = true;
        runScript("window.marlo.clear()");
        syncPlay();
        if (parentDialog == null) showSessionEnd();
    }

    private void showSessionEnd() {
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Сессия завершена")
                .setPositiveButton("Родительское меню", null)
                .setCancelable(false)
                .create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(button -> authenticate(false)));
        present(dialog, null);
    }

    private void showMessage(String title, String message) {
        present(new AlertDialog.Builder(this).setTitle(title).setMessage(message)
                .setPositiveButton("Закрыть", null).create(), null);
    }

    private void present(AlertDialog dialog, EditText focus) {
        present(dialog, focus, focus != null);
    }

    private void present(AlertDialog dialog, EditText focus, boolean secure) {
        AlertDialog previous = parentDialog;
        parentDialog = dialog;
        syncPlay();
        if (previous != null) previous.dismiss();
        dialog.setCanceledOnTouchOutside(false);
        dialog.setOnDismissListener(ignored -> {
            if (parentDialog != dialog) return;
            parentDialog = null;
            immersive();
            syncPlay();
            if (sessionEnded && resumed && !isFinishing()) showSessionEnd();
        });
        if (secure) dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (focus != null) {
            focus.requestFocus();
            dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
                    | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
        dialog.show();
    }

    private void syncPlay() {
        runScript("window.marlo.pause(" + (!resumed || parentDialog != null || sessionEnded) + ")");
    }

    private void runScript(String script) {
        if (webReady && web != null) web.evaluateJavascript("if (window.marlo) {" + script + ";}", null);
    }

    private void applySettings() {
        runScript("window.marlo.configure({style:" + settingIndex("style", STYLES.length, 0)
                + ",intensity:" + prefs.getInt("intensity", 100) / 100.0
                + ",fade:" + FADE_VALUES[settingIndex("fade", FADE_VALUES.length, 1)]
                + ",bubbleDelay:" + BUBBLE_DELAYS[settingIndex("bubble_speed", BUBBLE_DELAYS.length, 0)]
                + ",sound:" + prefs.getBoolean("sound", false)
                + ",vibration:" + prefs.getBoolean("vibration", false) + "})");
    }

    private void applyBrightness() {
        WindowManager.LayoutParams window = getWindow().getAttributes();
        window.screenBrightness = prefs.getInt("brightness", 65) / 100f;
        getWindow().setAttributes(window);
    }

    private int settingIndex(String name, int size, int fallback) {
        int index = prefs.getInt(name, fallback);
        return index >= 0 && index < size ? index : fallback;
    }

    private EditText credentialInput(String hint, boolean recovery) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setSingleLine(true);
        input.setInputType(recovery ? InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD
                : InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(recovery ? 24 : 8)});
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        return input;
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        float density = getResources().getDisplayMetrics().density;
        int side = Math.round(24 * density);
        layout.setPadding(side, Math.round(12 * density), side, Math.round(12 * density));
        return layout;
    }

    private LinearLayout wrap(View child) {
        LinearLayout result = column();
        result.addView(child);
        return result;
    }

    private TextView label(String text) {
        TextView label = new TextView(this);
        label.setText(text);
        label.setTextSize(16);
        label.setGravity(Gravity.CENTER_VERTICAL);
        label.setMinHeight(Math.round(36 * getResources().getDisplayMetrics().density));
        return label;
    }

    private SeekBar slider(LinearLayout layout, String name, int min, int max, int value) {
        TextView heading = label(getString(R.string.setting_percent, name, value));
        SeekBar bar = new SeekBar(this);
        bar.setContentDescription(name);
        bar.setMax(max - min);
        bar.setProgress(value - min);
        bar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onStartTrackingTouch(SeekBar seekBar) {}
            @Override public void onStopTrackingTouch(SeekBar seekBar) {}
            @Override public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                heading.setText(getString(R.string.setting_percent, name, min + progress));
            }
        });
        layout.addView(heading);
        layout.addView(bar);
        return bar;
    }

    private Spinner select(LinearLayout layout, String name, String[] options, int value) {
        Spinner field = new Spinner(this);
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, options);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        field.setAdapter(adapter);
        field.setSelection(value);
        field.setContentDescription(name);
        layout.addView(label(name));
        layout.addView(field);
        return field;
    }

    private Switch toggle(LinearLayout layout, String label, String key) {
        Switch setting = new Switch(this);
        setting.setText(label);
        setting.setChecked(prefs.getBoolean(key, false));
        setting.setMinHeight(Math.round(48 * getResources().getDisplayMetrics().density));
        layout.addView(setting);
        return setting;
    }
}
