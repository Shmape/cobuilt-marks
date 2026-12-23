// Mouse and keyboard for remote control on a Mac (used only while the person sharing has clicked
// Allow). The library used before (libnut) leaves Shift / Cmd / Ctrl / Option stuck down after they
// are released, can't double-click and can't Shift-click or Cmd-click. Built by "npm run native:mac".
#include <ApplicationServices/ApplicationServices.h>
#include <node_api.h>

static CGEventSourceRef src = NULL;
static CGPoint last = {0, 0};

static int numbers(napi_env env, napi_callback_info info, double *out, size_t want) {
  napi_value v[8];
  size_t n = 8;
  if (napi_get_cb_info(env, info, &n, v, NULL, NULL) != napi_ok || n < want) return 0;
  for (size_t i = 0; i < want; i++)
    if (napi_get_value_double(env, v[i], &out[i]) != napi_ok) return 0;
  return 1;
}

static void post(CGEventRef e) {
  if (!e) return;
  CGEventPost(kCGHIDEventTap, e);
  CFRelease(e);
}

// mouse(eventType, x, y, button, clickCount, modifierFlags)
static napi_value Mouse(napi_env env, napi_callback_info info) {
  double a[6];
  if (!numbers(env, info, a, 6)) return NULL;
  CGPoint p = CGPointMake(a[1], a[2]);
  CGEventRef e = CGEventCreateMouseEvent(src, (CGEventType)a[0], p, (CGMouseButton)a[3]);
  if (!e) return NULL;
  if (a[4] > 0) CGEventSetIntegerValueField(e, kCGMouseEventClickState, (int64_t)a[4]);
  CGEventSetIntegerValueField(e, kCGMouseEventDeltaX, (int64_t)(p.x - last.x));
  CGEventSetIntegerValueField(e, kCGMouseEventDeltaY, (int64_t)(p.y - last.y));
  CGEventSetFlags(e, (CGEventFlags)a[5]);
  last = p;
  post(e);
  return NULL;
}

// key(virtualKey, down, modifierFlags): the flags are what is held AFTER this key moved
static napi_value Key(napi_env env, napi_callback_info info) {
  double a[3];
  if (!numbers(env, info, a, 3)) return NULL;
  CGEventRef e = CGEventCreateKeyboardEvent(src, (CGKeyCode)a[0], a[1] != 0);
  if (!e) return NULL;
  // arrows, F keys and the number pad carry marks of their own: keep those
  CGEventFlags own = CGEventGetFlags(e) & (kCGEventFlagMaskNumericPad | kCGEventFlagMaskSecondaryFn);
  CGEventSetFlags(e, own | (CGEventFlags)a[2]);
  post(e);
  return NULL;
}

// scroll(dx, dy, modifierFlags) in pixels; up and left are positive
static napi_value Scroll(napi_env env, napi_callback_info info) {
  double a[3];
  if (!numbers(env, info, a, 3)) return NULL;
  CGEventRef e = CGEventCreateScrollWheelEvent(src, kCGScrollEventUnitPixel, 2, (int32_t)a[1], (int32_t)a[0]);
  if (!e) return NULL;
  CGEventSetFlags(e, (CGEventFlags)a[2]);
  post(e);
  return NULL;
}

// where(): the mouse position now
static napi_value Where(napi_env env, napi_callback_info info) {
  CGEventRef e = CGEventCreate(NULL);
  CGPoint p = e ? CGEventGetLocation(e) : CGPointZero;
  if (e) CFRelease(e);
  napi_value o, x, y;
  napi_create_object(env, &o);
  napi_create_double(env, p.x, &x);
  napi_create_double(env, p.y, &y);
  napi_set_named_property(env, o, "x", x);
  napi_set_named_property(env, o, "y", y);
  return o;
}

NAPI_MODULE_INIT() {
  src = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  // the person's own mouse and keyboard keep working while someone controls
  if (src) CGEventSourceSetLocalEventsSuppressionInterval(src, 0);
  struct { const char *name; napi_callback fn; } f[] = {{"mouse", Mouse}, {"key", Key}, {"scroll", Scroll}, {"where", Where}};
  for (int i = 0; i < 4; i++) {
    napi_value v;
    napi_create_function(env, f[i].name, NAPI_AUTO_LENGTH, f[i].fn, NULL, &v);
    napi_set_named_property(env, exports, f[i].name, v);
  }
  return exports;
}
