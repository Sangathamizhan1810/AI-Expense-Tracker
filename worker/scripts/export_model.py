"""
Export trained scikit-learn TF-IDF + LogisticRegression model (model.joblib)
to a compact JSON file for sub-millisecond inference inside Cloudflare Workers.
"""

import json
import os
import joblib
import numpy as np


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    repo_root = os.path.abspath(os.path.join(script_dir, '..', '..'))
    model_path = os.path.join(repo_root, 'model.joblib')
    out_path = os.path.join(repo_root, 'worker', 'src', 'model_weights.json')

    pipeline = joblib.load(model_path)
    vec = pipeline.named_steps['tfidf']
    clf = pipeline.named_steps['clf']

    # Map vocab_index -> term, ordered 0..N-1 for compact array lookup
    vocab_size = len(vec.vocabulary_)
    terms = [''] * vocab_size
    for term, idx in vec.vocabulary_.items():
        terms[int(idx)] = term

    # Round floats to 6 decimal places to keep bundle tiny with negligible precision loss
    idf = [round(float(x), 6) for x in vec.idf_]
    intercept = [round(float(x), 6) for x in clf.intercept_]
    coef = [
        [round(float(w), 6) for w in row]
        for row in clf.coef_
    ]

    payload = {
        'classes': [str(c) for c in clf.classes_],
        'sublinear_tf': bool(vec.sublinear_tf),
        'ngram_range': list(vec.ngram_range),
        'terms': terms,
        'idf': idf,
        'intercept': intercept,
        'coef': coef,
    }

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(payload, f, separators=(',', ':'), ensure_ascii=False)

    size_kb = os.path.getsize(out_path) / 1024.0
    print(f"[+] Exported {vocab_size} terms, {len(payload['classes'])} classes to {out_path} ({size_kb:.1f} KB)")


if __name__ == '__main__':
    main()
