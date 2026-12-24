//! パッケージの全文検索（SPEC.md §4.9）。起動中だけメモリーに置く（5,000 件ほどなので、作るのは一瞬で済む）。

use std::collections::HashMap;

use tantivy::collector::TopDocs;
use tantivy::query::{BoostQuery, DisjunctionMaxQuery, PhraseQuery, Query, TermQuery};
use tantivy::schema::{
    FAST, Field, IndexRecordOption, STORED, Schema, TextFieldIndexing, TextOptions,
};
use tantivy::{Index, IndexReader, TantivyDocument, TantivyError, Term};

use super::words::Word;

/// 索引に入れる 1 件分
pub struct Source<'a> {
    pub name: String,
    pub caption: &'a str,
    pub description: &'a str,
    pub topics: String,
}

pub struct SearchIndex {
    index: Index,
    reader: IndexReader,
    /// 項目と、一致したときの重み
    fields: Vec<(Field, f32)>,
    size: usize,
}

const ANALYZER: &str = "en_stem";

impl SearchIndex {
    pub fn build<'a>(sources: impl Iterator<Item = Source<'a>>) -> Result<Self, TantivyError> {
        let mut schema = Schema::builder();
        let text = TextOptions::default().set_indexing_options(
            TextFieldIndexing::default()
                .set_tokenizer(ANALYZER)
                .set_index_option(IndexRecordOption::WithFreqsAndPositions),
        );
        let id = schema.add_u64_field("id", FAST | STORED);
        let name = schema.add_text_field("name", text.clone());
        let caption = schema.add_text_field("caption", text.clone());
        let description = schema.add_text_field("description", text.clone());
        let topics = schema.add_text_field("topics", text);
        let index = Index::create_in_ram(schema.build());
        // 1 スレッドで書くと、書いた順と内部の番号がそろう
        let mut writer = index.writer_with_num_threads::<TantivyDocument>(1, 50_000_000)?;
        let mut size = 0;
        for (i, source) in sources.enumerate() {
            let mut doc = TantivyDocument::default();
            doc.add_u64(id, i as u64);
            doc.add_text(name, &source.name);
            doc.add_text(caption, source.caption);
            doc.add_text(description, source.description);
            doc.add_text(topics, &source.topics);
            writer.add_document(doc)?;
            size += 1;
        }
        writer.commit()?;
        Ok(SearchIndex {
            reader: index.reader()?,
            index,
            fields: vec![
                (name, 2.0),
                (caption, 2.0),
                (topics, 1.5),
                (description, 1.0),
            ],
            size,
        })
    }

    /// 言葉ごとに、一致したもの（番号）と点数を返す。点数はその言葉の中での最高点を 1 とする
    pub fn scores(&self, word: &Word) -> Result<HashMap<usize, f32>, TantivyError> {
        let mut analyzer = self
            .index
            .tokenizers()
            .get(ANALYZER)
            .expect("en_stem は tantivy に組み込まれている");
        let mut alternatives: Vec<Box<dyn Query>> = Vec::new();
        for text in &word.terms {
            let mut tokens = Vec::new();
            let mut stream = analyzer.token_stream(text);
            stream.process(&mut |token| tokens.push(token.text.clone()));
            for &(field, weight) in &self.fields {
                let terms: Vec<Term> = tokens
                    .iter()
                    .map(|t| Term::from_field_text(field, t))
                    .collect();
                let query: Box<dyn Query> = match terms.len() {
                    0 => continue,
                    1 => Box::new(TermQuery::new(
                        terms.into_iter().next().unwrap(),
                        IndexRecordOption::WithFreqs,
                    )),
                    _ => Box::new(PhraseQuery::new(terms)),
                };
                alternatives.push(Box::new(BoostQuery::new(query, weight)));
            }
        }
        if alternatives.is_empty() {
            return Ok(HashMap::new());
        }
        // どれか 1 つに強く一致すればよい。ほかの項目や言い換えにも一致すれば少し足す
        let query = DisjunctionMaxQuery::with_tie_breaker(alternatives, 0.2);
        let searcher = self.reader.searcher();
        let top = searcher.search(
            &query,
            &TopDocs::with_limit(self.size.max(1)).order_by_score(),
        )?;
        let best = top.first().map_or(1.0, |(score, _)| *score);
        let mut found = HashMap::with_capacity(top.len());
        for (score, address) in top {
            let ids = searcher
                .segment_reader(address.segment_ord)
                .fast_fields()
                .u64("id")?;
            if let Some(id) = ids.first(address.doc_id) {
                found.insert(id as usize, score / best);
            }
        }
        Ok(found)
    }
}
