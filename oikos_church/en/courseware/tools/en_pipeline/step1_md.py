"""Step 1: unify guide.md (Theme/Topic + chapter numbers). Asserts exact match counts."""
import re, shutil

MD = '/Users/brianw/projects/brian-site/brianinchrist/organicchurch/library/oikos_church_en/manuscript/guide.md'
shutil.copy2(MD, '/tmp/en_translation_review/fix/guide.md.orig')

t = open(MD, encoding='utf-8').read()
orig = t

reps = [
    ('## Chapter Two:', '## Chapter 2:'),
    ('## Chapter Three:', '## Chapter 3:'),
    ('## Chapter Eight:', '## Chapter 8:'),
    ('## Chapter Nine:', '## Chapter 9:'),
    ('## Chapter Twelve:', '## Chapter 12:'),
    ('## Chapter Thirteen:', '## Chapter 13:'),
    ('## Chapter Fourteen:', '## Chapter 14:'),
    ('## Chapter Fifteen:', '## Chapter 15:'),
    ('## Chapter Eighteen:', '## Chapter 18:'),
    ('theological blueprint of Chapter Eight', 'theological blueprint of Chapter 8'),
    ('### Topic One:', '### Theme One:'),
    ('### Topic Two:', '### Theme Two:'),
    ('### Topic Three:', '### Theme Three:'),
    ('### Topic 1:', '### Theme One:'),
    ('### Topic 2:', '### Theme Two:'),
    ('### Topic 3:', '### Theme Three:'),
]
for old, new in reps:
    n = t.count(old)
    assert n >= 1, 'NOT FOUND: ' + old
    t = t.replace(old, new)
    print(f'{n:2d}x  {old!r:45s} -> {new!r}')

# post-conditions
assert not re.search(r'Chapter (Two|Three|Eight|Nine|Twelve|Thirteen|Fourteen|Fifteen|Eighteen)\b', t), 'word-chapters remain'
assert 'Topic' not in t, 'Topic remains: ' + str([l for l in t.split('\n') if 'Topic' in l])
assert not re.search(r'Theme [0-9]', t), 'digit themes remain'
assert re.search(r'Chapter 8\b', t) and re.search(r'Chapter 18\b', t)
# TWJA: first occurrence already glossed?
m = [i+1 for i, l in enumerate(t.split('\n')) if 'TWJA' in l]
print('TWJA lines:', m)
first = t.split('\n')[m[0]-1]
assert 'The Way of Jesus and the Apostles' in first, 'TWJA first occurrence lacks gloss!'
print('TWJA first occurrence already has full gloss -> no change needed')
open(MD, 'w', encoding='utf-8', newline='').write(t)
print('guide.md written, CJK =', len(re.findall(r'[\u4e00-\u9fff]', t)))
