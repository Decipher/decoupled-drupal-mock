# How large a site

These are measurements of recordings of three generated sites, with 1,000, 10,000 and 100,000 nodes. Use them to choose [limits](#choosing-limits) and a [delay](#choosing-a-delay) for your own.

**A site of 10,000 nodes records whole. One of 100,000 needs a limit.** Without one, the recording of the largest site [stopped](#where-it-fails).

They were made on 29 and 30 December 2026. The sites and the tool ran on one machine, so there is no network in the times. Your site will answer slower.

## Time and requests

Each site was read in English alone. A time with a mark (≈) is an estimate, and the others are measured. The estimate adds 250 ms for each request to the time without a delay. It came within 2% for five runs that were measured both ways.

| Site    | Read as       | What was read                    | Requests | No delay | 250 ms delay |
| ------- | ------------- | -------------------------------- | -------: | -------: | -----------: |
| 1,000   | visitor       | everything                       |    3,351 |     44 s |       15 min |
| 1,000   | administrator | everything                       |    3,850 |     48 s |     ≈ 17 min |
| 10,000  | visitor       | everything                       |   21,659 |  4.5 min |        1.6 h |
| 10,000  | administrator | everything                       |   23,269 |  5.3 min |      ≈ 1.7 h |
| 100,000 | visitor       | newest 500 of every type         |    6,938 |  2.1 min |     ≈ 31 min |
| 100,000 | administrator | newest 500 of every type         |    8,644 |  2.2 min |     ≈ 38 min |
| 100,000 | visitor       | [these limits](#choosing-limits) |   11,390 |  2.9 min |     ≈ 50 min |
| 100,000 | administrator | [these limits](#choosing-limits) |   13,011 |  4.8 min |        ≈ 1 h |
| 100,000 | visitor       | newest 45,000 articles, no files |  172,952 |   40 min |       ≈ 13 h |
| 100,000 | administrator | newest 45,000 articles, no files |  177,729 |   65 min |       ≈ 13 h |
| 100,000 | visitor       | everything, which stopped        |    1,976 |    6 min |     ≈ 14 min |

The rows with 45,000 articles have all of the other types.

At its default a site that [may be production](snapshot-guide.md#requests-to-the-site) is read with 250 ms between requests, and any other with none.

**Most requests are router lookups.** The tool asks the router for each path, and a node has two: its alias and its system path. On the site of 10,000 nodes that was 18,369 of a visitor's 21,659 requests.

**A second language more than doubles the run.** The site of 1,000 nodes took 3,850 requests in English and 9,894 in English and French. Drupal lists each node in each language, and a language with a prefix is asked for each path in more than one way.

## Memory and size

| Site    | Read as       | What was read                    | Memory of `record` | Snapshot | Memory of `verify` |
| ------- | ------------- | -------------------------------- | -----------------: | -------: | -----------------: |
| 1,000   | visitor       | everything                       |             465 MB |    40 MB |             112 MB |
| 1,000   | administrator | everything                       |             460 MB |    40 MB |             113 MB |
| 10,000  | visitor       | everything                       |             1.4 GB |   427 MB |             817 MB |
| 10,000  | administrator | everything                       |             1.5 GB |   428 MB |             817 MB |
| 100,000 | visitor       | newest 500 of every type         |             739 MB |   192 MB |             389 MB |
| 100,000 | administrator | newest 500 of every type         |             740 MB |   192 MB |             361 MB |
| 100,000 | visitor       | [these limits](#choosing-limits) |             1.3 GB |   506 MB |             896 MB |
| 100,000 | administrator | [these limits](#choosing-limits) |             1.5 GB |   506 MB |             898 MB |
| 100,000 | visitor       | newest 45,000 articles, no files |             4.4 GB |   102 MB |             2.3 GB |
| 100,000 | administrator | newest 45,000 articles, no files |             4.8 GB |    97 MB |             2.2 GB |

The memory is the most that the process had at any time. `verify` and the mock need about the same, as both load the whole snapshot. The text of the generated sites repeats a few words, so it compresses better than yours will.

**Files are most of a snapshot.** The mock reads all of them into memory when it starts. The site of 10,000 nodes was recorded with 416 MB of files and again with none:

| 10,000 nodes, as a visitor | With files | Without |
| -------------------------- | ---------: | ------: |
| Snapshot                   |     427 MB |   11 MB |
| Memory of `record`         |     1.4 GB |  833 MB |
| Memory of the mock         |     730 MB |  307 MB |

## Answers of the mock

| Snapshot                                        | Loads in | Memory | First list | A resource | A list with a filter, a sort and an include |
| ----------------------------------------------- | -------: | -----: | ---------: | ---------: | ------------------------------------------: |
| 1,000 nodes                                     |    0.1 s | 137 MB |      18 ms |       2 ms |                                        6 ms |
| 10,000 nodes                                    |    0.6 s | 730 MB |      19 ms |       1 ms |                                       37 ms |
| 100,000 nodes, [these limits](#choosing-limits) |    0.6 s | 786 MB |      18 ms |       2 ms |                                        7 ms |
| 100,000 nodes, newest 45,000 articles           |    3.5 s | 2.2 GB |      39 ms |       2 ms |                                       1.9 s |

All were read as a visitor. The last has no files.

## Where it fails

**A type with too much text.** The recording of all 100,000 nodes as a visitor stopped after 6 minutes and 1,976 requests, with exit code 1. It wrote nothing:

```text
node--article has too much text for a snapshot. The first 49237 resources that were read have more than 500 million characters, which is the most that a snapshot can hold of a type in one language. Nothing was written.
Limit the type in the config, and record again: `"limits": { "node--article": { "newest": 500 } }`.
```

The tool makes one text of all resources of a type, and Node allows a text of 536,870,888 characters. The tool stops at 500,000,000, as the text can grow before it is written. The site has 53,876 published articles of about 10,200 characters each, which is more. The mock has the same limit when it loads a file. `record --plan` can't warn of it, as JSON:API doesn't say how many resources a type has.

To find how many of your resources fit, divide 500,000,000 by the size of one. A page of 50 tells the size:

```sh
curl -sg 'https://staging.example.org/jsonapi/node/article?page[limit]=50' | wc -c
```

The page of the generated site was 499 kB, so 10 kB for each article and room for about 50,000.

**Too many files.** The tool holds the files in memory until it writes the snapshot. A run with the newest 45,000 articles and 11,001 files, 4.2 GB of them, used 9.1 GB. The system then stopped it, as the container had no more memory. The same articles without files needed 4.4 GB and were recorded.

## Choosing limits

Limit a content type that has more than you test with. This config read the largest site in three minutes as a visitor, and its mock needs 786 MB:

```json
{
  "limits": { "node--*": { "newest": 500 } },
  "sanitize": { "types": { "path_alias--path_alias": "drop" } },
  "files": { "maxFileBytes": 5000000, "maxTotalBytes": 500000000 }
}
```

- **Limit nodes and not media or files.** A limit doesn't follow references, so a kept node can lose its media entity when the media type has a limit too. With the newest 500 of every type, the media of 105 of the 2,000 kept nodes were there. With the config above it was all of them. The generated nodes refer to a random picture, so a real site can do better.
- **Drop path aliases.** A visitor can't read them on most sites, so a snapshot has none by default, but the tool reads their list first. Dropping them saves 557 requests as an administrator on the site of 10,000 nodes, for the same snapshot.
- **Limit the files.** Set `files.maxTotalBytes` to what a developer's machine can spare, as the mock holds that much in memory. The files that kept content uses are taken first, and then the others in the order of the list. In the run above 1,713 of the 2,000 kept nodes have their picture, and the limit was full then. A file past the limit answers 404 for now, as [Public files](sanitization.md#public-files) says.
- **Name the languages that you need** in `languages`.

## Choosing a delay

The sites answered in about 10 ms as the median. With 250 ms between requests that is under four requests each second, and keeps one PHP process busy for 4% of the time. Lists of the largest site took 150 ms, and kept it busy for 38%.

To estimate a run, multiply its requests by the delay plus the time of an answer. Each node takes about two requests, for its alias and its system path. A limit shortens a run without asking the site for more at a time, so try one before a shorter delay.

## The sites

| What it has               | 1,000 | 10,000 | 100,000 |
| ------------------------- | ----: | -----: | ------: |
| Nodes                     | 1,000 | 10,000 | 100,000 |
| Pictures                  |   100 |  1,000 |  10,000 |
| Documents                 |    10 |    100 |   1,000 |
| Tags                      |    20 |    200 |   2,000 |
| Accounts of authors       |    10 |     50 |     500 |
| Path aliases              | 1,333 | 13,213 | 132,013 |
| Megabytes of public files |    39 |    416 |   4,190 |

- **Types:** six in ten nodes are articles and two are events. One is a page and one is a project.
- **Fields:** a body of three to eight paragraphs, with an introduction and a picture. A node refers to one category and up to three other nodes, and an article to up to three tags.
- **State:** one in ten nodes is unpublished, and three in ten have a French translation.
- **Files:** a picture is 316 kB on average and at most 1.4 MB. A document is 1 MB on average.
- **Not in them:** paragraphs, comments, Canvas pages and a third language. They add requests that these figures don't have.

Everything in them is made up, from a fixed seed. The same number of nodes gives the same content each time.

**Software:** the sites ran Drupal 11.5.1 on PHP 8.4.24 with an opcode cache, PHP's own server and MariaDB 10.11. The modules are Decoupled Router 2.1.0, JSON:API Menu Items 1.2.9, JSON:API Views 1.2.0 and Simple OAuth 6.1.5. The tool ran on Node 24.18.0, with its default heap limit of 4.5 GB.

**Machine:** a Linux container on an Apple ARM processor, with 18 cores. The container may use 16 GB of memory, and other work used about half of it. That work also shared the processor, so a time can be off. The run with [these limits](#choosing-limits) as a visitor took 2.9 minutes, and 4 minutes when it was repeated.

## Measuring it yourself

Both scripts are in the repository. The first needs an empty database, PHP and Composer. It serves the site on your own machine:

```sh
SCALE_DB_URL=mysql://user:password@127.0.0.1/scale scripts/scale/site.sh 1000 /tmp/scale-1k 8941
node scripts/scale/measure.mjs --site=http://127.0.0.1:8941 --site-dir=/tmp/scale-1k --out=/tmp/scale-out
```

It prints the figures as JSON. The comment at the start of `measure.mjs` lists its options, such as `--limit=500` and `--production`. For `--administrator`, first run [`setup`](snapshot-guide.md#visitor-or-administrator) with `--user=recorder`.
