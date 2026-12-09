"""Convert an open-source NSFW classifier (Keras) to TFLite for Screen Guard.

Recommended source: GantMan/nsfw_model on GitHub (MIT license) — MobileNetV2 224x224,
5 classes: drawings, hentai, neutral, porn, sexy. Download the Keras model (.h5) or SavedModel
from the repo's Releases page (check the license file again before shipping).

Usage (on your computer):
    pip install tensorflow==2.16.*
    python convert_model.py path/to/model.h5            # or a SavedModel folder
    -> nsfw_mobilenet_v2.tflite  (float16, ~5 MB)

Copy the output to android/app/src/main/assets/.
"""
import os
import sys

import numpy as np
import tensorflow as tf

src = sys.argv[1] if len(sys.argv) > 1 else "model.h5"
out = sys.argv[2] if len(sys.argv) > 2 else "nsfw_mobilenet_v2.tflite"

if os.path.isdir(src):
    converter = tf.lite.TFLiteConverter.from_saved_model(src)
else:
    model = tf.keras.models.load_model(src, compile=False)
    print("input:", model.input_shape, "output:", model.output_shape)
    converter = tf.lite.TFLiteConverter.from_keras_model(model)

converter.optimizations = [tf.lite.Optimize.DEFAULT]
converter.target_spec.supported_types = [tf.float16]
tflite = converter.convert()
with open(out, "wb") as f:
    f.write(tflite)
print(f"wrote {out} ({len(tflite) / 1e6:.1f} MB)")

# Sanity check: shapes the Kotlin code expects (1x224x224x3 float in, 1x5 out).
interp = tf.lite.Interpreter(model_content=tflite)
interp.allocate_tensors()
i = interp.get_input_details()[0]
o = interp.get_output_details()[0]
print("tflite input", i["shape"], i["dtype"], "output", o["shape"])
assert list(i["shape"][1:]) == [224, 224, 3], "NsfwClassifier.INPUT must match"
assert o["shape"][-1] == 5, "NsfwClassifier.LABELS must match"
interp.set_tensor(i["index"], np.random.rand(1, 224, 224, 3).astype(np.float32))
interp.invoke()
print("ok, sample output sums to", float(interp.get_tensor(o["index"]).sum()))
