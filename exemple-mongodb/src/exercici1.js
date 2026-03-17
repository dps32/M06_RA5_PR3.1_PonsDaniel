const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { MongoClient } = require('mongodb');

const xmlFilePath = path.join(__dirname, '../../data/Posts.xml');
const logDir = path.join(__dirname, '../../data/logs');
const logFilePath = path.join(logDir, 'exercici1.log');


const mongoUrl = 'mongodb://127.0.0.1:27017';
const databaseName = 'stackexchange';
const collectionName = 'questions_top_viewcount';
const topLimit = 10000;


// logger
function createLogger() {
    if (!fs.existsSync(logDir)) {
        fs.mkdirSync(logDir, { recursive: true });
    }

    const fileStream = fs.createWriteStream(logFilePath, { flags: 'a' });

    function write(level, message) {
        const line = `[${new Date().toISOString()}] [${level}] ${message}`;
        fileStream.write(line + '\n');

        if (level === 'ERROR') {
            console.error(line);
            return;
        }

        console.log(line);
    }

    return {
        info: function (message) {
            write('INFO', message);
        },
        error: function (message) {
            write('ERROR', message);
        },
        close: function () {
            fileStream.end();
        }
    };
}

// pasar las entidades html a su formato en texto normal
function decodeHtml(text) {
    if (text === undefined || text === null || text === '') {
        return '';
    }

    let result = String(text);

    if (result.indexOf('&') === -1) {
        return result;
    }

    // reemplazar html basico
    const htmlEntities = {
        '&lt;': '<',
        '&gt;': '>',
        '&amp;': '&',
        '&quot;': '"',
        '&apos;': "'"
    };


    // reemplazar cada entidad
    for (const entity in htmlEntities) {
        if (Object.prototype.hasOwnProperty.call(htmlEntities, entity)) {
            result = result.split(entity).join(htmlEntities[entity]);
        }
    }

    // manejar entidades numericas hex y decimales, ej: &#x3C; y &#60;
    result = result.replace(/&#x([0-9a-fA-F]+);/g, function (_, hex) {
        return String.fromCharCode(parseInt(hex, 16));
    });
    result = result.replace(/&#([0-9]+);/g, function (_, dec) {
        return String.fromCharCode(parseInt(dec, 10));
    });

    return result;
}

// extraer los atributos de una row
function parseAttributesFromRow(line) {
    const attrs = {};
    const regex = /([A-Za-z0-9_:-]+)="([^"]*)"/g;
    let match = regex.exec(line);


    while (match !== null) {
        attrs[match[1]] = match[2];
        match = regex.exec(line);
    }

    return attrs;
}


// generar el objeto de pregunta para el mongo
function buildQuestionDocument(attrs) {
    const fields = [
        'Id',
        'PostTypeId',
        'AcceptedAnswerId',
        'CreationDate',
        'Score',
        'ViewCount',
        'Body',
        'OwnerUserId',
        'LastActivityDate',
        'Title',
        'Tags',
        'AnswerCount',
        'CommentCount',
        'ContentLicense'
    ];

    const question = {};

    // por cada field, decodificamos el valor y lo añadimos al objeto
    for (let i = 0; i < fields.length; i += 1) {
        const field = fields[i];

        if (field === 'ViewCount') {
            question[field] = decodeHtml(attrs[field] || '0');
        } else {
            question[field] = decodeHtml(attrs[field] || '');
        }
    }


    return { question: question };
}

function getViewCount(document) {
    if (!document || !document.question || !document.question.ViewCount) {
        return 0;
    }

    const parsed = Number(document.question.ViewCount);
    if (Number.isNaN(parsed)) {
        return 0;
    }


    return parsed;
}

function findMinViewIndex(rows) {
    let minIndex = 0;
    let minViews = getViewCount(rows[0]);

    for (let i = 1; i < rows.length; i += 1) {
        const rowViews = getViewCount(rows[i]);

        if (rowViews < minViews) {
            minViews = rowViews;
            minIndex = i;
        }
    }

    return minIndex;
}


// leer el xml y extraer las mas vistas
async function readTopQuestionsFromXML(filePath, logger) {
    if (!fs.existsSync(filePath)) {
        throw new Error('No exite el fichero XML: ' + filePath);
    }

    const topRows = [];
    const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
    const rl = readline.createInterface({
        input: stream,
        crlfDelay: Infinity
    });

    // leemos cada linea del xml
    for await (const line of rl) {
        if (line.indexOf('<row ') === -1) {
            continue;
        }

        const attrs = parseAttributesFromRow(line);

        // el tipo 1 son las preguntas
        if (attrs.PostTypeId !== '1') {
            continue;
        }

        const currentDoc = buildQuestionDocument(attrs);
        const currentViews = getViewCount(currentDoc);

        if (topRows.length < topLimit) {
            topRows.push(currentDoc);
        } else {
            const minIndex = findMinViewIndex(topRows);
            const minViews = getViewCount(topRows[minIndex]);

            if (currentViews > minViews) {
                topRows[minIndex] = currentDoc;
            }
        }

    }

    logger.info('Top final: ' + topRows.length);

    return topRows;
}

// cargar las preguntas al mongodb
async function loadDataToMongoDB() {
    const logger = createLogger();
    const client = new MongoClient(mongoUrl);

    logger.info('Inicio');
    try {
        const topQuestions = await readTopQuestionsFromXML(xmlFilePath, logger);

        await client.connect();
        logger.info('Conectado a MongoDB');

        const database = client.db(databaseName);
        const collection = database.collection(collectionName);

        if (topQuestions.length === 0) {
            logger.info('No hay documentos para insertar');
            return;
        }

        const result = await collection.insertMany(topQuestions, { ordered: true });
        logger.info('Insertados: ' + result.insertedCount);
        logger.info('Proceso terminado.');
    } catch (error) {
        logger.error('Error: ' + error.message);
        process.exitCode = 1;
    } finally {
        await client.close();
        logger.close();
    }
}

loadDataToMongoDB();
