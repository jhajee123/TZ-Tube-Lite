package dev.cobalt.coat;

import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.WeakHashMap;

/**
 * Tablet Touch Edition helper attached exclusively in -Tablet builds.
 * Converts touch swipe gestures into trusted Chromium ImeAdapterImpl DPAD
 * navigation events and provides an unobtrusive collapsible Mini D-Pad + Back pill.
 */
public final class TabletTouchOverlay {
  private static final WeakHashMap<CobaltActivity, TabletTouchOverlay> INSTANCES =
      new WeakHashMap<>();

  private final CobaltActivity mActivity;
  private final Handler mHandler = new Handler(Looper.getMainLooper());
  private final float mDensity;
  private final float mTouchSlop;
  private final float mSwipeStartSlop;
  private final float mStepY;
  private final float mStepX;

  private FrameLayout mRoot;
  private TextView mPill;
  private LinearLayout mPad;
  private boolean mExpanded = false;

  // Gesture state for screen swipe-to-Dpad
  private boolean mInSyntheticCancel = false;
  private boolean mTouchOnOverlay = false;
  private boolean mSwiping = false;
  private int mAxis = 0; // 0=none, 1=vertical, 2=horizontal
  private float mDownX;
  private float mDownY;
  private float mLastStepX;
  private float mLastStepY;

  // Pill drag state
  private float mPillDownRawX;
  private float mPillDownRawY;
  private float mPillStartTx;
  private float mPillStartTy;
  private boolean mPillDragging = false;

  private TabletTouchOverlay(CobaltActivity activity) {
    mActivity = activity;
    try {
      mActivity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
    } catch (Throwable ignored) {}
    mDensity = activity.getResources().getDisplayMetrics().density;
    mTouchSlop = ViewConfiguration.get(activity).getScaledTouchSlop();
    mSwipeStartSlop = Math.max(mTouchSlop * 2.0f, dp(24));
    mStepY = dp(68);
    mStepX = dp(88);
    buildUi();
  }

  public static void attach(final CobaltActivity activity) {
    if (activity == null) return;
    Runnable r =
        new Runnable() {
          @Override
          public void run() {
            synchronized (INSTANCES) {
              if (!INSTANCES.containsKey(activity)) {
                INSTANCES.put(activity, new TabletTouchOverlay(activity));
              }
            }
          }
        };
    if (Looper.myLooper() == Looper.getMainLooper()) {
      r.run();
    } else {
      activity.runOnUiThread(r);
    }
  }

  public static boolean onActivityTouch(CobaltActivity activity, MotionEvent ev) {
    if (activity == null || ev == null) return false;
    TabletTouchOverlay inst;
    synchronized (INSTANCES) {
      inst = INSTANCES.get(activity);
    }
    return inst != null && inst.handleTouch(ev);
  }

  private float dp(float v) {
    return v * mDensity;
  }

  private int dpip(float v) {
    return Math.round(v * mDensity);
  }

  private void buildUi() {
    mRoot = new FrameLayout(mActivity);
    mRoot.setClickable(false);
    mRoot.setFocusable(false);
    mRoot.setFocusableInTouchMode(false);
    mRoot.setClipChildren(false);
    mRoot.setClipToPadding(false);

    // 1. Collapsed draggable pill at bottom-right
    mPill = new TextView(mActivity);
    mPill.setText("PAD");
    mPill.setTextColor(Color.WHITE);
    mPill.setTextSize(11);
    mPill.setTypeface(Typeface.DEFAULT_BOLD);
    mPill.setGravity(Gravity.CENTER);
    mPill.setFocusable(false);
    mPill.setFocusableInTouchMode(false);
    GradientDrawable pillBg = new GradientDrawable();
    pillBg.setColor(0xB8181818);
    pillBg.setCornerRadius(dp(18));
    pillBg.setStroke(dpip(1), 0x55FFFFFF);
    mPill.setBackground(pillBg);
    FrameLayout.LayoutParams pillLp = new FrameLayout.LayoutParams(dpip(48), dpip(34));
    pillLp.gravity = Gravity.BOTTOM | Gravity.END;
    pillLp.rightMargin = dpip(14);
    pillLp.bottomMargin = dpip(14);
    mPill.setLayoutParams(pillLp);
    mPill.setOnTouchListener(
        new View.OnTouchListener() {
          @Override
          public boolean onTouch(View v, MotionEvent event) {
            switch (event.getActionMasked()) {
              case MotionEvent.ACTION_DOWN:
                mPillDownRawX = event.getRawX();
                mPillDownRawY = event.getRawY();
                mPillStartTx = v.getTranslationX();
                mPillStartTy = v.getTranslationY();
                mPillDragging = false;
                return true;
              case MotionEvent.ACTION_MOVE: {
                float dx = event.getRawX() - mPillDownRawX;
                float dy = event.getRawY() - mPillDownRawY;
                if (!mPillDragging && Math.hypot(dx, dy) > mTouchSlop) {
                  mPillDragging = true;
                }
                if (mPillDragging) {
                  float minTx = -(mRoot.getWidth() - v.getWidth() - dpip(20));
                  float minTy = -(mRoot.getHeight() - v.getHeight() - dpip(20));
                  v.setTranslationX(Math.max(minTx, Math.min(dp(4), mPillStartTx + dx)));
                  v.setTranslationY(Math.max(minTy, Math.min(dp(4), mPillStartTy + dy)));
                }
                return true;
              }
              case MotionEvent.ACTION_UP:
                if (!mPillDragging) {
                  setExpanded(true);
                }
                mPillDragging = false;
                return true;
              default:
                mPillDragging = false;
                return false;
            }
          }
        });
    mRoot.addView(mPill);

    // 2. Expanded compact 3x3 Mini D-Pad + Back + Minimize card
    mPad = new LinearLayout(mActivity);
    mPad.setOrientation(LinearLayout.VERTICAL);
    mPad.setPadding(dpip(8), dpip(8), dpip(8), dpip(8));
    mPad.setFocusable(false);
    mPad.setFocusableInTouchMode(false);
    mPad.setVisibility(View.GONE);
    GradientDrawable padBg = new GradientDrawable();
    padBg.setColor(0xDE161616);
    padBg.setCornerRadius(dp(18));
    padBg.setStroke(dpip(1), 0x55FFFFFF);
    mPad.setBackground(padBg);
    FrameLayout.LayoutParams padLp =
        new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    padLp.gravity = Gravity.BOTTOM | Gravity.END;
    padLp.rightMargin = dpip(14);
    padLp.bottomMargin = dpip(14);
    mPad.setLayoutParams(padLp);

    int cell = dpip(44);
    int gap = dpip(4);

    // Row 1: Back | Up | Collapse
    LinearLayout row1 = makeRow();
    row1.addView(makeKeyButton("\u21A9", KeyEvent.KEYCODE_BACK, false, 0xFF2B2B2B, cell, gap));
    row1.addView(makeKeyButton("\u25B2", KeyEvent.KEYCODE_DPAD_UP, true, 0xFF333333, cell, gap));
    row1.addView(makeCollapseButton(cell, gap));
    mPad.addView(row1);

    // Row 2: Left | OK (YouTube Red) | Right
    LinearLayout row2 = makeRow();
    row2.addView(makeKeyButton("\u25C0", KeyEvent.KEYCODE_DPAD_LEFT, true, 0xFF333333, cell, gap));
    row2.addView(makeKeyButton("OK", KeyEvent.KEYCODE_DPAD_CENTER, false, 0xFFCC0000, cell, gap));
    row2.addView(makeKeyButton("\u25B6", KeyEvent.KEYCODE_DPAD_RIGHT, true, 0xFF333333, cell, gap));
    mPad.addView(row2);

    // Row 3: Home-left spacer | Down | spacer
    LinearLayout row3 = makeRow();
    row3.addView(makeSpacer(cell, gap));
    row3.addView(makeKeyButton("\u25BC", KeyEvent.KEYCODE_DPAD_DOWN, true, 0xFF333333, cell, gap));
    row3.addView(makeSpacer(cell, gap));
    mPad.addView(row3);

    mRoot.addView(mPad);

    mActivity.addContentView(
        mRoot,
        new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
  }

  private LinearLayout makeRow() {
    LinearLayout r = new LinearLayout(mActivity);
    r.setOrientation(LinearLayout.HORIZONTAL);
    r.setFocusable(false);
    return r;
  }

  private View makeSpacer(int size, int gap) {
    View v = new View(mActivity);
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(size, size);
    lp.setMargins(gap, gap, gap, gap);
    v.setLayoutParams(lp);
    return v;
  }

  private TextView makeButtonView(String label, int color, int size, int gap) {
    TextView tv = new TextView(mActivity);
    tv.setText(label);
    tv.setTextColor(Color.WHITE);
    tv.setTextSize(14);
    tv.setTypeface(Typeface.DEFAULT_BOLD);
    tv.setGravity(Gravity.CENTER);
    tv.setFocusable(false);
    tv.setFocusableInTouchMode(false);
    GradientDrawable bg = new GradientDrawable();
    bg.setColor(color);
    bg.setCornerRadius(dp(12));
    tv.setBackground(bg);
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(size, size);
    lp.setMargins(gap, gap, gap, gap);
    tv.setLayoutParams(lp);
    return tv;
  }

  private View makeCollapseButton(int size, int gap) {
    final TextView tv = makeButtonView("\u2715", 0xFF2B2B2B, size, gap);
    tv.setOnClickListener(
        new View.OnClickListener() {
          @Override
          public void onClick(View v) {
            setExpanded(false);
          }
        });
    return tv;
  }

  private View makeKeyButton(
      String label, final int keyCode, final boolean repeatable, int color, int size, int gap) {
    final TextView tv = makeButtonView(label, color, size, gap);
    final Runnable repeatTask =
        new Runnable() {
          @Override
          public void run() {
            if (tv.isPressed()) {
              sendKeyTap(keyCode);
              mHandler.postDelayed(this, 165);
            }
          }
        };
    tv.setOnTouchListener(
        new View.OnTouchListener() {
          @Override
          public boolean onTouch(View v, MotionEvent event) {
            switch (event.getActionMasked()) {
              case MotionEvent.ACTION_DOWN:
                v.setPressed(true);
                v.setAlpha(0.75f);
                sendKeyTap(keyCode);
                if (repeatable) {
                  mHandler.removeCallbacks(repeatTask);
                  mHandler.postDelayed(repeatTask, 340);
                }
                return true;
              case MotionEvent.ACTION_UP:
              case MotionEvent.ACTION_CANCEL:
                v.setPressed(false);
                v.setAlpha(1.0f);
                mHandler.removeCallbacks(repeatTask);
                return true;
              default:
                return false;
            }
          }
        });
    return tv;
  }

  private void setExpanded(boolean expanded) {
    mExpanded = expanded;
    mPad.setVisibility(expanded ? View.VISIBLE : View.GONE);
    mPill.setVisibility(expanded ? View.GONE : View.VISIBLE);
  }

  private void sendKeyTap(final int keyCode) {
    try {
      mActivity.dispatchKeyEventToIme(keyCode, KeyEvent.ACTION_DOWN);
      mHandler.postDelayed(
          new Runnable() {
            @Override
            public void run() {
              if (!mActivity.isDestroyed() && !mActivity.isFinishing()) {
                mActivity.dispatchKeyEventToIme(keyCode, KeyEvent.ACTION_UP);
              }
            }
          },
          40);
    } catch (Throwable ignored) {}
  }

  private static boolean isHit(View view, float rawX, float rawY) {
    if (view == null || view.getVisibility() != View.VISIBLE) return false;
    int[] loc = new int[2];
    view.getLocationOnScreen(loc);
    return rawX >= loc[0]
        && rawX <= loc[0] + view.getWidth()
        && rawY >= loc[1]
        && rawY <= loc[1] + view.getHeight();
  }

  private boolean handleTouch(MotionEvent ev) {
    if (mInSyntheticCancel) return false;

    int action = ev.getActionMasked();
    if (action == MotionEvent.ACTION_DOWN) {
      View activeControl = mExpanded ? (View) mPad : (View) mPill;
      mTouchOnOverlay = isHit(activeControl, ev.getRawX(), ev.getRawY());
      mSwiping = false;
      mAxis = 0;
      if (mTouchOnOverlay) {
        return false;
      }
      mDownX = ev.getX();
      mDownY = ev.getY();
      mLastStepX = mDownX;
      mLastStepY = mDownY;
      return false;
    }

    if (mTouchOnOverlay) {
      if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
        mTouchOnOverlay = false;
      }
      return false;
    }

    if (action == MotionEvent.ACTION_MOVE) {
      if (ev.getPointerCount() > 1) return false;
      float curX = ev.getX();
      float curY = ev.getY();
      float totalDx = curX - mDownX;
      float totalDy = curY - mDownY;

      if (!mSwiping) {
        if (Math.hypot(totalDx, totalDy) > mSwipeStartSlop) {
          mSwiping = true;
          mAxis = Math.abs(totalDy) >= Math.abs(totalDx) ? 1 : 2;
          mLastStepX = mDownX;
          mLastStepY = mDownY;
          mInSyntheticCancel = true;
          try {
            MotionEvent cancel = MotionEvent.obtain(ev);
            cancel.setAction(MotionEvent.ACTION_CANCEL);
            mActivity.dispatchTouchEvent(cancel);
            cancel.recycle();
          } finally {
            mInSyntheticCancel = false;
          }
        } else {
          return false;
        }
      }

      int steps = 0;
      if (mAxis == 1) {
        while (curY - mLastStepY <= -mStepY && steps < 2) {
          mLastStepY -= mStepY;
          sendKeyTap(KeyEvent.KEYCODE_DPAD_DOWN);
          steps++;
        }
        while (curY - mLastStepY >= mStepY && steps < 2) {
          mLastStepY += mStepY;
          sendKeyTap(KeyEvent.KEYCODE_DPAD_UP);
          steps++;
        }
        if (steps >= 2) mLastStepY = curY;
      } else if (mAxis == 2) {
        while (curX - mLastStepX <= -mStepX && steps < 2) {
          mLastStepX -= mStepX;
          sendKeyTap(KeyEvent.KEYCODE_DPAD_RIGHT);
          steps++;
        }
        while (curX - mLastStepX >= mStepX && steps < 2) {
          mLastStepX += mStepX;
          sendKeyTap(KeyEvent.KEYCODE_DPAD_LEFT);
          steps++;
        }
        if (steps >= 2) mLastStepX = curX;
      }
      return true;
    }

    if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
      if (mSwiping) {
        mSwiping = false;
        mAxis = 0;
        return true;
      }
      if (mExpanded && action == MotionEvent.ACTION_UP) {
        setExpanded(false);
      }
    }
    return false;
  }
}
